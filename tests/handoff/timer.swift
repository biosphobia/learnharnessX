import Foundation

@main struct TimerSmoke {
    static func main() throws {
        let zero = Date(timeIntervalSince1970: 1_796_400_001)
        func at(_ seconds: Double) -> Date { zero.addingTimeInterval(seconds) }
        var timer = StudyTimer()
        precondition(timer.coachContext(now:zero).isEmpty)
        precondition(!timer.update(.pause, at:zero))
        precondition(timer.update(.start, at:zero))
        precondition(!timer.update(.start, at:at(1)))
        precondition(timer.update(.mark(""), at:at(13)))
        precondition(timer.active!.marks.first?.label == "Q1")
        precondition(timer.update(.pause, at:at(30)))
        precondition(!timer.update(.mark("Paused"), at:at(40)))
        precondition(!timer.update(.pause, at:at(40)))
        precondition(timer.total(at:at(90)) == 30_000)
        precondition(timer.update(.resume, at:at(90)))
        precondition(!timer.update(.resume, at:at(95)))
        precondition(!timer.update(.mark(String(repeating:"😃",count:31)),at:at(96)))
        precondition(timer.update(.mark(" ⑵ 加速度 "), at:at(105)))
        let restored = try JSONDecoder().decode(StudyTimer.self, from:JSONEncoder().encode(timer))
        precondition(restored == timer)
        precondition(restored.active?.duration(at(110)) == 50_000)
        precondition(restored.active?.split(1) == 32_000)
        precondition(restored.active?.marks.last?.label == "⑵ 加速度")
        precondition(restored.coachContext(now:at(110)).contains("加速度"))
        precondition(timer.update(.finish, at:at(120)))
        precondition(!timer.update(.finish, at:at(130)))
        precondition(timer.active == nil && timer.total(at:at(200)) == 60_000)
        precondition(timer.update(.start,at:at(200)))
        precondition(timer.update(.pause,at:at(218)))
        precondition(timer.update(.finish,at:at(250)))
        precondition(timer.total(at:at(280)) == 78_000)
        precondition(StudyTimer.display(3_666_000) == "1:01:06")
        let encoded = try JSONSerialization.jsonObject(with:JSONEncoder().encode(restored)) as! [String:Any]
        let runs = encoded["runs"] as! [[String:Any]]
        var duplicate = runs[0]
        duplicate["id"] = UUID().uuidString
        for data in [[runs[0], duplicate], [runs[0],runs[0]], [runs[0].merging(["since": -1]) { _, updated in updated }]] {
            let broken = try JSONSerialization.data(withJSONObject:["runs":data])
            precondition((try? JSONDecoder().decode(StudyTimer.self,from:broken)) == nil)
        }
        print("Swift study timer, UTF-16 labels, lap durations, paused finish, handoff validation and Coach context verified")
    }
}
