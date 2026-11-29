import SwiftUI
import UIKit
import WidgetKit

// Platen's home-screen widgets: a photo ("on this day", else a favourite) and
// backup progress.
//
// Everything shown here is prepared by the app and written to the shared App
// Group by src/widgets/update.tsx, under the flat keys read below. Keep the two
// in step. The widgets never reach the server: they would need the app's
// sign-in, and a widget that silently fails to authenticate is worse than one
// that is a little stale.

private let appGroup = "group.com.platen.app"

private let accent = Color(red: 0x8B / 255, green: 0x7C / 255, blue: 0xF6 / 255)
private let violetLight = Color(red: 0xA9 / 255, green: 0x9D / 255, blue: 0xFF / 255)
private let violetDeep = Color(red: 0x6A / 255, green: 0x57 / 255, blue: 0xE8 / 255)
private let surface = Color(red: 0x14 / 255, green: 0x14 / 255, blue: 0x18 / 255)
private let warning = Color(red: 0xF0 / 255, green: 0xB4 / 255, blue: 0x4C / 255)

// MARK: - Data

struct PlatenData {
  var signedIn: Bool
  var photo: UIImage?
  var photoAssetId: String
  var photoTitle: String
  var photoSubtitle: String
  var backupKnown: Bool
  var backupEnabled: Bool
  var backupPercent: Int
  var backupHeadline: String
  var backupPending: Int
  var backupLastRun: Date?
  var backupWaitingFor: String

  static let placeholder = PlatenData(
    signedIn: true,
    photo: nil,
    photoAssetId: "",
    photoTitle: "3 years ago today",
    photoSubtitle: "June 4, 2023",
    backupKnown: true,
    backupEnabled: true,
    backupPercent: 98,
    backupHeadline: "24 left to back up",
    backupPending: 24,
    backupLastRun: Date().addingTimeInterval(-12 * 60),
    backupWaitingFor: ""
  )

  static func load() -> PlatenData {
    let defaults = UserDefaults(suiteName: appGroup)
    let string = { (key: String) in defaults?.string(forKey: key) ?? "" }
    let int = { (key: String) in defaults?.integer(forKey: key) ?? 0 }

    var image: UIImage?
    let base64 = string("photoBase64")
    if !base64.isEmpty, let data = Data(base64Encoded: base64) {
      image = UIImage(data: data)
    }

    // JavaScript's toISOString(): 2026-11-28T23:00:00.000Z
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let lastRun = string("backupLastRun")

    return PlatenData(
      signedIn: int("signedIn") == 1,
      photo: image,
      photoAssetId: string("photoAssetId"),
      photoTitle: string("photoTitle"),
      photoSubtitle: string("photoSubtitle"),
      backupKnown: int("backupKnown") == 1,
      backupEnabled: int("backupEnabled") == 1,
      backupPercent: int("backupPercent"),
      backupHeadline: string("backupHeadline"),
      backupPending: int("backupPending"),
      backupLastRun: lastRun.isEmpty ? nil : iso.date(from: lastRun),
      backupWaitingFor: string("backupWaitingFor")
    )
  }
}

struct PlatenEntry: TimelineEntry {
  let date: Date
  let data: PlatenData
}

struct PlatenProvider: TimelineProvider {
  func placeholder(in context: Context) -> PlatenEntry {
    PlatenEntry(date: Date(), data: .placeholder)
  }

  func getSnapshot(in context: Context, completion: @escaping (PlatenEntry) -> Void) {
    completion(PlatenEntry(date: Date(), data: context.isPreview ? .placeholder : .load()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<PlatenEntry>) -> Void) {
    // The app reloads the widgets whenever it has something new. This refresh
    // only keeps the relative "last backup" time from drifting.
    let entry = PlatenEntry(date: Date(), data: .load())
    completion(Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(30 * 60))))
  }
}

// MARK: - Photo widget

struct PhotoWidgetView: View {
  let entry: PlatenEntry

  var body: some View {
    let data = entry.data

    ZStack(alignment: .bottomLeading) {
      if let image = data.photo, data.signedIn {
        GeometryReader { geometry in
          Image(uiImage: image)
            .resizable()
            .scaledToFill()
            .frame(width: geometry.size.width, height: geometry.size.height)
            .clipped()
        }

        LinearGradient(
          colors: [.clear, .black.opacity(0.65)],
          startPoint: .center,
          endPoint: .bottom
        )

        VStack(alignment: .leading, spacing: 2) {
          Text(data.photoTitle)
            .font(.system(size: 15, weight: .bold))
            .foregroundColor(.white)
            .lineLimit(1)
          Text(data.photoSubtitle)
            .font(.system(size: 12))
            .foregroundColor(.white.opacity(0.9))
            .lineLimit(1)
        }
        .padding(14)
      } else {
        LinearGradient(
          colors: [violetLight, violetDeep],
          startPoint: .topLeading,
          endPoint: .bottomTrailing
        )

        VStack(alignment: .leading, spacing: 6) {
          Image(systemName: "photo.on.rectangle.angled")
            .font(.system(size: 26, weight: .semibold))
          Text(data.signedIn ? "Open Platen to pick a photo" : "Sign in to Platen")
            .font(.system(size: 14, weight: .semibold))
        }
        .foregroundColor(.white)
        .padding(14)
      }
    }
    .widgetURL(URL(string: data.photoAssetId.isEmpty ? "platen://" : "platen://photo/\(data.photoAssetId)"))
    .containerBackground(for: .widget) { surface }
  }
}

struct PlatenPhotoWidget: Widget {
  let kind = "PlatenPhoto"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: PlatenProvider()) { entry in
      PhotoWidgetView(entry: entry)
    }
    .configurationDisplayName("Platen photo")
    .description("A photo from this day in past years, or one of your favourites.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    // The photo runs to the edges.
    .contentMarginsDisabled()
  }
}

// MARK: - Backup widget

struct BackupWidgetView: View {
  let entry: PlatenEntry

  var body: some View {
    let data = entry.data

    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 6) {
        Image(systemName: "arrow.up.circle.fill")
          .foregroundColor(accent)
        Text("Backup")
          .font(.system(size: 13, weight: .semibold))
          .foregroundColor(.secondary)
        Spacer(minLength: 0)
        if data.signedIn && data.backupKnown {
          Text("\(data.backupPercent)%")
            .font(.system(size: 15, weight: .bold))
            .foregroundColor(accent)
        }
      }

      Spacer(minLength: 0)

      if data.signedIn && data.backupKnown {
        Text(data.backupHeadline)
          .font(.system(size: 16, weight: .bold))
          .foregroundColor(.white)
          .lineLimit(2)
          .minimumScaleFactor(0.8)

        ProgressView(value: Double(min(max(data.backupPercent, 0), 100)), total: 100)
          .tint(accent)

        detail(data)
          .font(.system(size: 12))
          .lineLimit(1)
          .minimumScaleFactor(0.8)
      } else {
        Text("Sign in to Platen")
          .font(.system(size: 16, weight: .bold))
          .foregroundColor(.white)
        Text("Then turn on automatic backup.")
          .font(.system(size: 12))
          .foregroundColor(.secondary)
      }
    }
    .widgetURL(URL(string: data.signedIn ? "platen://backup" : "platen://"))
    .containerBackground(for: .widget) { surface }
  }

  @ViewBuilder
  private func detail(_ data: PlatenData) -> some View {
    if !data.backupEnabled {
      Text("Automatic backup is off").foregroundColor(warning)
    } else if !data.backupWaitingFor.isEmpty && data.backupPending > 0 {
      Text(data.backupWaitingFor).foregroundColor(warning)
    } else if let lastRun = data.backupLastRun {
      Text("Last backup \(lastRun, style: .relative) ago").foregroundColor(.secondary)
    } else {
      Text("Not run yet").foregroundColor(.secondary)
    }
  }
}

struct PlatenBackupWidget: Widget {
  let kind = "PlatenBackup"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: PlatenProvider()) { entry in
      BackupWidgetView(entry: entry)
    }
    .configurationDisplayName("Platen backup")
    .description("How much of your camera roll is backed up, and when it last ran.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

// MARK: - Bundle

@main
struct PlatenWidgets: WidgetBundle {
  var body: some Widget {
    PlatenPhotoWidget()
    PlatenBackupWidget()
  }
}
