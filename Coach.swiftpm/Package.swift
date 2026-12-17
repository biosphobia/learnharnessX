// swift-tools-version: 5.9
import PackageDescription
import AppleProductTypes

let package = Package(
    name: "Coach",
    platforms: [.iOS("18.0")],
    products: [
        .iOSApplication(
            name: "Coach", targets: ["AppModule"],
            bundleIdentifier: "org.learnharnessx.coachpad", displayVersion: "0.14", bundleVersion: "14",
            appIcon: .placeholder(icon: .calculator), accentColor: .presetColor(.teal),
            supportedDeviceFamilies: [.pad],
            supportedInterfaceOrientations: [.portrait, .landscapeLeft, .landscapeRight, .portraitUpsideDown],
            capabilities: [
                .microphone(purposeString: "Listen while you think aloud on the Blackboard."),
                .speechRecognition(purposeString: "Transcribe your thoughts and questions for Coach."),
                .incomingNetworkConnections(), .outgoingNetworkConnections()
            ]
        )
    ],
    targets: [.executableTarget(name: "AppModule", path: ".")]
)
