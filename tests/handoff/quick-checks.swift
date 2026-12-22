import Foundation

@main struct QuickCheckTests {
    static func main() throws {
        let start = Date(timeIntervalSince1970:1_798_000_000)
        let decoder = JSONDecoder()
        func decode(_ body:String) throws -> Reply {
            try decoder.decode(Reply.self,from:Data(body.utf8))
        }
        for invalid in ["null","true","42","{}",#"["a",1]"#,#"["a"]"#,#"["a","b","c","d","e","f"]"#,
                        #"["ok"," "]"#,#"["yes"," YES "]"#,#"["a  b","A B"]"#,#"["a\nb","c"]"#,
                        #"["ok","?"]"#,#"["ok","？"]"#,#"["ok","NOT SURE"]"#,
                        "[\"ok\",\"\(String(repeating:"🍎",count:91))\"]"] {
            let reply = try decode("{\"message\":\"Feedback\",\"choices\":\(invalid)}")
            precondition(reply.message == "Feedback" && reply.choices?.lines == nil)
        }
        var stream = MessageStream()
        _ = stream.feed(#"{"message":"What is 3 − 4?","choices":[" 1 ","−1","7"]}"#)
        let prompt = try stream.finish()
        var book = Notebook()
        book.accept(prompt,action:.ask,targets:[],now:start)
        var lesson = book.lessons[0]
        let first = lesson.quickCheck!
        precondition(first.body == "What is 3 − 4?" && first.lines == ["A) 1","B) −1","C) 7"])
        let photo = TaggedPhoto(tag:"Work",data:Data([9]))
        lesson.draftPhotos = [photo]
        lesson.confidence = "4"
        lesson.pages[0].typed = "scratch"
        lesson.thoughts = "my note\nsecond line"
        precondition(lesson.pick("A) 1",for:first.entryID))
        precondition(lesson.pick("B) −1",for:first.entryID))
        precondition(lesson.thoughts == "B) −1\nmy note\nsecond line")
        precondition(lesson.pick("B) −1",for:first.entryID) && lesson.thoughts == "my note\nsecond line")
        precondition(!lesson.pick("D) 4",for:first.entryID) && !lesson.pick("?",for:UUID()))
        precondition(lesson.draftPhotos == [photo] && lesson.confidence == "4" && lesson.pages[0].typed == "scratch")
        lesson.course!.quiet = true
        precondition(lesson.quickCheck == nil && !lesson.allowsQuickCheck(.answer))
        lesson.course!.quiet = false
        lesson.course!.exams = [MockExam(title:"Test",minutes:10,questions:[ExamItem(question:"Test",marks:2,rubric:"Key")])]
        precondition(lesson.quickCheck == nil && !lesson.allowsQuickCheck(.answer))
        lesson.course!.exams = []
        lesson.entries.append(Entry(coach:true,text:"Hint",origin:"coach",activity:"Small hint"))
        precondition(lesson.quickCheck?.body == "Hint\n\nWhat is 3 − 4?")
        lesson.entries.append(Entry(coach:true,text:"New",origin:"coach",activity:"Next problem"))
        precondition(lesson.quickCheck == nil && !lesson.pick("A) 1",for:first.entryID))

        let choice = try decoder.decode(CoachChoice.self,from:Data(#"{"directive":{"unit":"M1","reason":"Signs","minutes":2,"task":"Which sign?"},"choices":["+","−"]}"#.utf8))
        let next = try decode(#"{"message":"Feedback","directive":{"unit":"M2","reason":"Roots","minutes":3,"task":"Explain why."},"checks":[{"name":"Signs","result":"independent","evidence":"Picked A","dimensions":["transfer"]}],"unitChecks":[{"unit":"M1","result":"independent","evidence":"Picked A"}],"claim":"Signs","because":"Signs","evidence":"Picked A"}"#)
        let miss = try decode(#"{"message":"Check the sign","checks":[{"name":"Signs","result":"miss","evidence":"Picked B","dimensions":["transfer"]}],"unitChecks":[{"unit":"M1","result":"miss","evidence":"Picked B"}]}"#)
        book = Notebook()
        book.lessons[0].loadUEC(0,now:start)
        precondition(book.lessons[0].quickCheck == nil)
        book.accept(next,action:.answer,targets:[],now:start)
        try book.chooseUEC(choice.directive,now:start,choices:choice.choices)
        let ready = book
        let question = book.lessons[0].quickCheck!
        precondition(question.body == choice.directive.task)
        precondition(book.lessons[0].pick("A) +",for:question.entryID))
        let answer = Entry(coach:false,text:"A) +",origin:"learner",activity:"Check my work")
        let later = start.addingTimeInterval(90_000)
        book.accept(next,action:.answer,targets:[],now:later,submission:answer)
        let completed = book.lessons[0]
        precondition(completed.quickCheck == nil && completed.course?.uec?.directive?.unit == "M2")
        precondition(completed.ideas.count == ready.lessons[0].ideas.count && completed.ideas.first?.learned == ready.lessons[0].ideas.first?.learned)
        precondition(completed.course?.uec?.coverage["M1"]?.passes == 1)
        precondition(completed.entries.last?.studyTopics == [choice.directive.topic!.title])
        precondition(book.learning?.work.count == 2 && book.learning?.skills["signs"]?.history.count == 1)
        precondition(book.learning?.skills["signs"]?.due == ready.learning?.skills["signs"]?.due)
        book = ready
        book.accept(miss,action:.answer,targets:[],now:later,submittedText:"?")
        precondition(book.learning?.skills["signs"]?.history.count == 1 && book.lessons[0].course?.uec?.coverage["M1"]?.passes == 1)
        book = ready
        book.accept(Reply(message:"Hint"),action:.hint,targets:[],now:start)
        book.accept(miss,action:.answer,targets:[],now:start.addingTimeInterval(20),submittedText:"B) −")
        precondition(book.learning?.skills["signs"]?.history.last?.axes == ["recognition"])
        precondition(book.lessons[0].course?.uec?.coverage["M1"]?.result == "miss")
        precondition(book.learning?.work.last?.seconds == 20)
        print("Swift quick checks verified for drafts, malformed options, hints, recognition, repair and no guessing credit")
    }
}
