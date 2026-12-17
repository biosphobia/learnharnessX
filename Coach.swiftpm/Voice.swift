import SwiftUI
import Speech
import AVFoundation

@MainActor final class Voice: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    @Published var listening = false
    @Published var transcript = ""
    @Published var warning = ""
    @Published var speaking = false
    private let synth = AVSpeechSynthesizer()
    private let engine = AVAudioEngine()
    private var task: SFSpeechRecognitionTask?
    private var tapped = false
    private var generation = UUID()
    private var silence: Task<Void,Never>?
    private var retries = 0
    var submit: ((String)->Void)?
    var interrupted: ((String)->Void)?
    var bargeIn:(()->Void)?
    var headset:Bool {
        AVAudioSession.sharedInstance().currentRoute.outputs.contains {
            [.headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE].contains($0.portType)
        }
    }
    var choices: [AVSpeechSynthesisVoice] {
        AVSpeechSynthesisVoice.speechVoices().sorted { $0.quality.rawValue > $1.quality.rawValue }
    }
    override init() { super.init(); synth.delegate = self }
    func speak(_ message:String,_ prefs:Preferences,japanese:Bool = false) {
        let text = MessageStream.speechText(message).trimmingCharacters(in:.whitespacesAndNewlines)
        guard !text.isEmpty, text != "SILENT" else { return }
        if listening && !headset { endCapture() }
        let audio = AVAudioSession.sharedInstance()
        do {
            if !listening { try audio.setCategory(.playback,mode:.spokenAudio); try audio.setActive(true) }
        } catch { warning = error.localizedDescription }
        let math = ["²":" squared ","³":" cubed ","√":" square root of ","×":" times ","÷":" divided by ","=":" equals ","≤":" less than or equal to ","≥":" greater than or equal to ","π":" pi ","−":" minus "]
        let u = AVSpeechUtterance(string:japanese ? text : math.reduce(text) { $0.replacingOccurrences(of:$1.key,with:$1.value) })
        if japanese { u.voice = choices.first(where:{ $0.language == "ja-JP" }) ?? AVSpeechSynthesisVoice(language:"ja-JP") }
        else { u.voice = AVSpeechSynthesisVoice(identifier:prefs.voice) ?? choices.first(where: { $0.language == "en-US" }) ?? AVSpeechSynthesisVoice(language:"en-US") }
        u.rate = prefs.rate
        speaking = true
        synth.speak(u)
    }
    func interrupt() {
        synth.stopSpeaking(at:.immediate)
        speaking = false
        if listening && !tapped { capture() }
    }
    nonisolated func speechSynthesizer(_ synthesizer:AVSpeechSynthesizer,didFinish utterance:AVSpeechUtterance) {
        Task { @MainActor in
            guard !self.synth.isSpeaking else { return }
            self.speaking = false
            if self.listening && !self.tapped { self.capture() }
        }
    }
    private var recognitionLocale = "en-US"
    func enable(japanese:Bool = false) async {
        let attempt = UUID()
        generation = attempt
        warning = ""
        let granted = await AVAudioApplication.requestRecordPermission()
        let status = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning:$0) } }
        guard granted, status == .authorized else { warning = "Allow microphone and speech recognition in Settings."; return }
        guard generation == attempt, UIApplication.shared.applicationState == .active else { return }
        recognitionLocale = japanese ? "ja-JP" : "en-US"
        do {
            let audio = AVAudioSession.sharedInstance()
            try audio.setCategory(.playAndRecord,mode:.default,options:[.defaultToSpeaker,.allowBluetooth])
            try audio.setActive(true)
            listening = true
            retries = 0
            if !speaking || headset { capture() }
        } catch { warning = error.localizedDescription }
    }
    private var recognizer: SFSpeechRecognizer?
    private func capture() {
        guard listening, !tapped, (!speaking || headset) else { return }
        guard let rec = SFSpeechRecognizer(locale:Locale(identifier:recognitionLocale)), rec.isAvailable, rec.supportsOnDeviceRecognition else {
            warning = "On-device recognition unavailable for \(recognitionLocale). Use keyboard dictation or type."
            stop(); return
        }
        recognizer = rec
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        let id = UUID()
        generation = id
        let node = engine.inputNode
        let format = node.outputFormat(forBus:0)
        guard format.sampleRate > 0, format.channelCount > 0 else { warning = "No microphone input."; stop(); return }
        node.installTap(onBus:0,bufferSize:1024,format:format) { buffer,_ in request.append(buffer) }
        tapped = true
        do { try engine.start() } catch { warning = error.localizedDescription; stop(); return }
        task = rec.recognitionTask(with:request) { [weak self] result,error in
            let words = result?.bestTranscription.formattedString
            let final = result?.isFinal == true
            Task { @MainActor in
                guard let self, self.generation == id else { return }
                if let words, !words.isEmpty {
                    if self.speaking && self.headset { self.bargeIn?() }
                    self.retries = 0
                    self.transcript = words
                    self.silence?.cancel()
                    self.silence = Task {
                        try? await Task.sleep(for:.milliseconds(1650))
                        if !Task.isCancelled && id == self.generation { self.commit() }
                    }
                }
                if final || error != nil {
                    if self.transcript.isEmpty {
                        self.endCapture()
                        self.retries += 1
                        if self.retries > 3 { self.warning = "Speech stopped. Tap the microphone to restart."; self.stop(); return }
                        try? await Task.sleep(for:.seconds(1))
                        self.capture()
                    } else { self.commit() }
                }
            }
        }
    }
    private func commit() {
        let words = transcript
        endCapture(preserve:false)
        if !words.isEmpty { submit?(words) }
        capture()
    }
    private func endCapture(preserve:Bool = true) {
        if preserve && !transcript.isEmpty { interrupted?(transcript) }
        generation = UUID()
        silence?.cancel()
        if tapped { engine.stop(); engine.inputNode.removeTap(onBus:0); tapped = false }
        task?.cancel()
        task = nil
        transcript = ""
    }
    func stop() {
        listening = false
        endCapture()
        interrupt()
        try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation)
    }
}
