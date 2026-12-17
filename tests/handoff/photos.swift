import Foundation
@main struct PhotoTests {
 static func main() throws {
  var book=Notebook()
  book.lessons[0].loadUEC(0)
  book.lessons[0].course?.uec?.checked=[0]
  book.lessons[0].course?.quiet=false
  let pages=(1...8).map { TaggedPhoto(tag:"Q"+String($0),data:Data([255,216,UInt8($0)])) }
  precondition(TaggedPhoto.valid(pages))
  precondition(!TaggedPhoto.valid(pages+[pages[0]]))
  precondition(!TaggedPhoto.valid([TaggedPhoto(tag:"",data:Data(count:750001))]))
  precondition(TaggedPhoto.label(String(repeating:"😼",count:31)).utf16.count == 60)
  book.lessons[0].draftPhotos=pages
  precondition(!book.startOral(0))
  book.lessons[0].draftPhotos=nil
  precondition(book.startOral(0))
  book.lessons[0].draftPhotos=pages
  let r=book.lessons[0].course!.uec!.oral!
  let context=try r.context(lesson:book.lessons[0],answer:"")
  precondition(context.images==pages.map{$0.data})
  precondition(context.text.contains("Q8"))
  try book.acceptOral(OralReply(message:"説明"),answer:"",photo:Data([3]),photos:pages)
  precondition(!book.lessons[0].hasPhotoDraft)
  precondition(book.lessons[0].entries.suffix(2).first?.photos==pages)
  book.lessons[0].draftPhotos=[pages[0]]
  let second=try book.lessons[0].course!.uec!.oral!.context(lesson:book.lessons[0],answer:"")
  precondition(second.images.count==10)
  let newPhotos=book.lessons[0].draftPhotos
  precondition((try? book.acceptOral(OralReply(message:"Bad",scores:[0,0,0,0,3]),answer:"",photo:nil,photos:newPhotos)) == nil)
  precondition(book.lessons[0].hasPhotoDraft)
  var exam=MockExam(title:"Mock",minutes:10,questions:[ExamItem(question:"Q?",marks:10,rubric:"A",photos:pages)])
  exam.submit()
  _ = try exam.grade(ExamGrade(rows:[ExamGrade.Row(number:1,score:10,feedback:"OK",category:"OK",checks:nil)]))
  precondition(exam.percent==100)
  book.lessons[0].course!.exams=[exam]
  let packet=try JSONEncoder().encode(StudyTransfer(book))
  let imported=try JSONDecoder().decode(StudyTransfer.self,from:packet).checked(against:Notebook())
  precondition(imported.lessons[0].course?.exams[0].questions[0].photos==pages)
  precondition(imported.lessons[0].draftPhotos==newPhotos)
  precondition(imported.lessons[0].entries.suffix(2).first?.photos==pages)
  print("Tagged photos, limits, retention, transfer, oral and mock checks passed.")
 }
}
