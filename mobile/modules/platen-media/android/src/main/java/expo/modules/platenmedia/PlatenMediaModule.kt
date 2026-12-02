package expo.modules.platenmedia

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ClipData
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.View
import android.widget.RemoteViews
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.nio.ByteBuffer

/**
 * The few gallery things Android does that the Expo libraries do not:
 *
 * - Moving photos to the phone's own trash (Android 11+), so a delete can be
 *   undone for 30 days. expo-media-library only deletes outright. On Android
 *   12+, once the person allows Platen "media management", Android stops
 *   asking them to confirm each time.
 * - Sharing several files at once. expo-sharing takes a single file.
 * - Being handed a photo by the camera when its thumbnail is tapped. The
 *   camera asks with a "review" action, which React Native's Linking ignores
 *   (it only passes on "view").
 * - Haptics through the system's own touch feedback, which is crisper than a
 *   vibration pattern and follows the phone's "touch feedback" setting.
 * - Trimming a video without re-encoding it: the samples between two times
 *   are copied into a new file, so it is quick and loses nothing.
 * - Photo widgets that change every few seconds. Android redraws a widget on
 *   its own at most every half hour, so these are drawn as a ViewFlipper: the
 *   home screen is handed the photos once and flips through them itself,
 *   without waking the app for each.
 */
class PlatenMediaModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private var pendingTrash: Promise? = null
  private var handledIntent: Intent? = null

  override fun definition() = ModuleDefinition {
    Name("PlatenMedia")

    Events(REVIEW_EVENT)

    Function("haptic") { kind: String ->
      val constant = when (kind) {
        "longPress" -> HapticFeedbackConstants.LONG_PRESS
        "tick" -> HapticFeedbackConstants.CLOCK_TICK
        "confirm" ->
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM
          else HapticFeedbackConstants.VIRTUAL_KEY
        "reject" ->
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.REJECT
          else HapticFeedbackConstants.LONG_PRESS
        else -> HapticFeedbackConstants.VIRTUAL_KEY
      }
      val activity: Activity? = appContext.currentActivity
      if (activity != null) {
        activity.runOnUiThread {
          activity.window?.decorView?.performHapticFeedback(constant)
        }
      }
      activity != null
    }

    // Copies the part of a video between two times into a new MP4. It starts
    // at the keyframe at or before `startMs`, as a cut without re-encoding must.
    AsyncFunction("trimVideoAsync") { input: String, output: String, startMs: Double, endMs: Double, promise: Promise ->
      try {
        val outputPath = Uri.parse(output).path ?: throw IllegalArgumentException("Nowhere to save the video.")
        trimVideo(Uri.parse(input), File(outputPath), (startMs * 1000).toLong(), (endMs * 1000).toLong())
        promise.resolve(null)
      } catch (e: Exception) {
        promise.reject("ERR_TRIM", e.message ?: "Could not trim the video.", e)
      }
    }

    Function("canFlipWidgetPhotos") { true }

    // Draws a photo widget as a flipper over these photos. Each photo is a map
    // of assetId, base64 (a JPEG), title and subtitle; tapping one opens it.
    AsyncFunction("showPhotoFlipper") {
      widgetId: Int, photos: List<Map<String, Any?>>, intervalMs: Int, showCaption: Boolean, widthDp: Int, heightDp: Int ->
      val density = context.resources.displayMetrics.density
      // Sized to the widget: a widget's bitmaps share a memory budget of about
      // one and a half screens, and a dozen full photos would overrun it.
      val targetWidth = (maxOf(widthDp, 110) * density).toInt().coerceAtMost(MAX_FLIP_EDGE)
      val targetHeight = (maxOf(heightDp, 110) * density).toInt().coerceAtMost(MAX_FLIP_EDGE)

      val views = RemoteViews(context.packageName, R.layout.platen_photo_flipper)
      views.removeAllViews(R.id.platen_flipper)
      views.setInt(R.id.platen_flipper, "setFlipInterval", maxOf(intervalMs, 1000))

      photos.forEachIndexed { index, photo ->
        val encoded = photo["base64"] as? String ?: return@forEachIndexed
        val bitmap = decodeToCover(encoded, targetWidth, targetHeight) ?: return@forEachIndexed
        val item = RemoteViews(context.packageName, R.layout.platen_photo_flip_item)
        item.setImageViewBitmap(R.id.platen_flip_image, bitmap)
        if (showCaption) {
          item.setTextViewText(R.id.platen_flip_title, photo["title"] as? String ?: "")
          item.setTextViewText(R.id.platen_flip_subtitle, photo["subtitle"] as? String ?: "")
          item.setViewVisibility(R.id.platen_flip_caption, View.VISIBLE)
        } else {
          item.setViewVisibility(R.id.platen_flip_caption, View.GONE)
        }
        val assetId = photo["assetId"] as? String
        if (assetId != null) {
          val intent = Intent(Intent.ACTION_VIEW, Uri.parse("platen://photo/$assetId"))
            .setPackage(context.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          val pending = PendingIntent.getActivity(
            context,
            widgetId * 64 + index,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
          )
          item.setOnClickPendingIntent(R.id.platen_flip_item, pending)
        }
        views.addView(R.id.platen_flipper, item)
      }

      AppWidgetManager.getInstance(context).updateAppWidget(widgetId, views)
    }

    // Whether a charger is connected, whatever the battery is doing. Android's
    // charging status reads "not charging" while plugged in when the phone
    // holds the battery below full on purpose (Samsung's "Protect battery"
    // stops at 85%), and expo-battery reports that as unplugged. The plug
    // itself is what "only while charging" means. Null when unknown.
    Function("isPluggedIn") {
      val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
      val plugged = battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1) ?: -1
      if (plugged < 0) null else plugged != 0
    }

    Function("canTrash") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
    }

    // With "media management" allowed (Android 12+), the trash request below
    // is approved at once, without Android's "Allow Platen to move this photo
    // to trash?" dialog.
    Function("canSkipTrashPrompt") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && MediaStore.canManageMedia(context)
    }

    Function("canAskToSkipTrashPrompt") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    }

    // Opens Android's page for Platen's "media management" switch.
    Function("openSkipTrashPromptSettings") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val intent = Intent(Settings.ACTION_REQUEST_MANAGE_MEDIA, Uri.parse("package:${context.packageName}"))
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        true
      } else {
        false
      }
    }

    // Resolves true once Android has moved them, false if the person said no.
    AsyncFunction("trashAsync") { ids: List<String>, promise: Promise ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val uris = mediaUris(ids)
        if (uris.isEmpty()) {
          promise.resolve(true)
        } else if (pendingTrash != null) {
          promise.reject("ERR_TRASH_BUSY", "Another delete is waiting for an answer.", null)
        } else {
          val request = MediaStore.createTrashRequest(context.contentResolver, uris, true)
          pendingTrash = promise
          try {
            appContext.throwingActivity.startIntentSenderForResult(
              request.intentSender,
              TRASH_REQUEST_CODE,
              null,
              0,
              0,
              0
            )
          } catch (e: Exception) {
            pendingTrash = null
            promise.reject("ERR_TRASH_FAILED", e.message ?: "Could not ask Android to move them to the trash.", e)
          }
        }
      } else {
        promise.reject("ERR_TRASH_UNAVAILABLE", "This version of Android has no trash.", null)
      }
    }

    AsyncFunction("shareAsync") { uris: List<String>, mimeType: String, title: String ->
      val parsed = ArrayList<Uri>()
      for (uri in uris) parsed.add(Uri.parse(uri))
      if (parsed.isNotEmpty()) {
        val intent = if (parsed.size == 1) {
          Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, parsed[0])
        } else {
          Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, parsed)
        }
        intent.type = mimeType
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        // The receiving app is only allowed to read what is listed here.
        val clip = ClipData.newRawUri(null, parsed[0])
        for (i in 1 until parsed.size) clip.addItem(ClipData.Item(parsed[i]))
        intent.clipData = clip

        val chooser = Intent.createChooser(intent, title)
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        appContext.throwingActivity.startActivity(chooser)
      }
    }

    // The photo the camera opened Platen with, once: later calls return null.
    Function("takeLaunchReview") {
      val intent = appContext.currentActivity?.intent
      if (intent == null || intent === handledIntent) {
        null
      } else {
        handledIntent = intent
        reviewUri(intent)
      }
    }

    OnNewIntent { intent ->
      val uri = reviewUri(intent)
      if (uri != null) {
        handledIntent = intent
        val body = Bundle()
        body.putString("uri", uri)
        sendEvent(REVIEW_EVENT, body)
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == TRASH_REQUEST_CODE) {
        pendingTrash?.resolve(payload.resultCode == Activity.RESULT_OK)
        pendingTrash = null
      }
    }
  }

  /**
   * A base64 JPEG decoded no larger than needed to cover width x height (the
   * view crops it), in RGB_565: half the memory, and no photo needs alpha.
   */
  private fun decodeToCover(encoded: String, width: Int, height: Int): Bitmap? {
    val bytes = try {
      Base64.decode(encoded, Base64.DEFAULT)
    } catch (e: IllegalArgumentException) {
      return null
    }
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

    var sample = 1
    while (bounds.outWidth / (sample * 2) >= width && bounds.outHeight / (sample * 2) >= height) sample *= 2
    val options = BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.RGB_565
    }
    val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null

    val scale = maxOf(width.toFloat() / decoded.width, height.toFloat() / decoded.height)
    if (scale >= 1f) return decoded
    val scaled = Bitmap.createScaledBitmap(
      decoded,
      maxOf(1, (decoded.width * scale).toInt()),
      maxOf(1, (decoded.height * scale).toInt()),
      true
    )
    if (scaled !== decoded) decoded.recycle()
    return scaled
  }

  private fun trimVideo(input: Uri, output: File, startUs: Long, endUs: Long) {
    val extractor = MediaExtractor()
    extractor.setDataSource(context, input, null)
    var muxer: MediaMuxer? = null
    try {
      output.parentFile?.mkdirs()
      val writer = MediaMuxer(output.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      muxer = writer

      val tracks = HashMap<Int, Int>()
      var bufferSize = 4 * 1024 * 1024
      var rotation = 0
      for (index in 0 until extractor.trackCount) {
        val format = extractor.getTrackFormat(index)
        val mime = format.getString(MediaFormat.KEY_MIME) ?: continue
        val isVideo = mime.startsWith("video/")
        if (!isVideo && !mime.startsWith("audio/")) continue
        if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
          bufferSize = maxOf(bufferSize, format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE))
        }
        if (isVideo && format.containsKey(MediaFormat.KEY_ROTATION)) {
          rotation = format.getInteger(MediaFormat.KEY_ROTATION)
        }
        extractor.selectTrack(index)
        tracks[index] = writer.addTrack(format)
      }
      if (tracks.isEmpty()) throw IllegalArgumentException("There is no video or sound in this file.")
      writer.setOrientationHint(rotation)
      writer.start()

      extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
      val buffer = ByteBuffer.allocate(bufferSize)
      val info = MediaCodec.BufferInfo()
      var baseUs = -1L
      while (true) {
        val size = extractor.readSampleData(buffer, 0)
        if (size < 0) break
        val timeUs = extractor.sampleTime
        if (timeUs > endUs) break
        if (baseUs < 0) baseUs = timeUs
        val track = tracks[extractor.sampleTrackIndex]
        // A sound sample from just before the keyframe the cut starts on is left out.
        if (track != null && timeUs >= baseUs) {
          info.offset = 0
          info.size = size
          info.presentationTimeUs = timeUs - baseUs
          info.flags =
            if ((extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
          writer.writeSampleData(track, buffer, info)
        }
        extractor.advance()
      }
      writer.stop()
    } finally {
      muxer?.release()
      extractor.release()
    }
  }

  private fun reviewUri(intent: Intent): String? {
    val action = intent.action ?: return null
    if (!REVIEW_ACTIONS.contains(action)) return null
    return intent.data?.toString()
  }

  /** expo-media-library ids are MediaStore ids; the trash wants each one's image or video address. */
  private fun mediaUris(ids: List<String>): List<Uri> {
    val numeric = ids.mapNotNull { it.toLongOrNull() }
    if (numeric.isEmpty()) return emptyList()

    val result = mutableListOf<Uri>()
    val projection = arrayOf(MediaStore.MediaColumns._ID, MediaStore.Files.FileColumns.MEDIA_TYPE)
    val selection = MediaStore.MediaColumns._ID + " IN (" + numeric.joinToString(",") + ")"
    context.contentResolver.query(
      MediaStore.Files.getContentUri("external"),
      projection,
      selection,
      null,
      null
    )?.use { cursor ->
      val idColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
      val typeColumn = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE)
      while (cursor.moveToNext()) {
        val base: Uri? = when (cursor.getInt(typeColumn)) {
          MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
          MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
          else -> null
        }
        if (base != null) result.add(ContentUris.withAppendedId(base, cursor.getLong(idColumn)))
      }
    }
    return result
  }

  companion object {
    /** The longest edge, in pixels, of each photo handed to a flipping widget. */
    private const val MAX_FLIP_EDGE = 720
    private const val TRASH_REQUEST_CODE = 7391
    private const val REVIEW_EVENT = "onReview"
    private val REVIEW_ACTIONS = setOf(
      "com.android.camera.action.REVIEW",
      "android.provider.action.REVIEW"
    )
  }
}
