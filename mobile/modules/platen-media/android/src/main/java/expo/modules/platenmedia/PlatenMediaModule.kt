package expo.modules.platenmedia

import android.app.Activity
import android.content.ClipData
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.view.HapticFeedbackConstants
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The few gallery things Android does that the Expo libraries do not:
 *
 * - Moving photos to the phone's own trash (Android 11+), so a delete can be
 *   undone for 30 days. expo-media-library only deletes outright.
 * - Sharing several files at once. expo-sharing takes a single file.
 * - Being handed a photo by the camera when its thumbnail is tapped. The
 *   camera asks with a "review" action, which React Native's Linking ignores
 *   (it only passes on "view").
 * - Haptics through the system's own touch feedback, which is crisper than a
 *   vibration pattern and follows the phone's "touch feedback" setting.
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

    Function("canTrash") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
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
    private const val TRASH_REQUEST_CODE = 7391
    private const val REVIEW_EVENT = "onReview"
    private val REVIEW_ACTIONS = setOf(
      "com.android.camera.action.REVIEW",
      "android.provider.action.REVIEW"
    )
  }
}
