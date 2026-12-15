import Foundation

final class Storage {
    let local = URL.documentsDirectory.appendingPathComponent("Coach-notebook.json")
    var folder: URL?
    var known: UUID?
    var pending = false
    var blocked = false
    init() {
        if let data = UserDefaults.standard.data(forKey:"folder") {
            var stale = false
            folder = try? URL(resolvingBookmarkData:data,options:[],relativeTo:nil,bookmarkDataIsStale:&stale)
        }
        known = (UserDefaults.standard.string(forKey:"known") ?? "").uuidValue
        pending = UserDefaults.standard.bool(forKey:"pending")
    }
    func decode(_ url:URL) throws -> Notebook {
        let book = try JSONDecoder().decode(Notebook.self,from:Data(contentsOf:url))
        guard book.valid else { throw Failure("Invalid notebook. No changes made.") }
        return book
    }
    func save(_ book:Notebook, changed:Bool = true) throws {
        try JSONEncoder().encode(book).write(to:local,options:[.atomic,.completeFileProtection])
        pending = changed
        UserDefaults.standard.set(changed,forKey:"pending")
    }
    func disconnect() {
        folder = nil
        known = nil
        blocked = false
        for key in ["known","folder"] { UserDefaults.standard.removeObject(forKey:key) }
    }
    func attach(_ url:URL) throws {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let bookmark = try url.bookmarkData(options:.minimalBookmark,includingResourceValuesForKeys:nil,relativeTo:nil)
        disconnect()
        folder = url
        UserDefaults.standard.set(bookmark,forKey:"folder")
    }
    func sync(_ book:Notebook, useRemote:Bool = false) throws -> Notebook? {
        guard let folder else { return nil }
        let access = folder.startAccessingSecurityScopedResource()
        defer { if access { folder.stopAccessingSecurityScopedResource() } }
        let url = folder.appendingPathComponent("Coach-notebook.json")
        guard url.standardizedFileURL != local.standardizedFileURL else { throw Failure("Choose a separate iCloud Drive folder.") }
        var problem:NSError?
        var failure:Error?
        var incoming:Notebook?
        NSFileCoordinator().coordinate(writingItemAt:url,options:[],error:&problem) { target in
            do {
                let fm = FileManager.default
                if fm.fileExists(atPath:target.path) {
                    let other = try self.decode(target)
                    if other.revision != book.revision && (other.revision != self.known || useRemote) {
                        if useRemote || (!self.pending && self.known != nil) {
                            let backup = self.local.deletingLastPathComponent().appendingPathComponent("Coach-backup.json")
                            try JSONEncoder().encode(book).write(to:backup,options:.atomic)
                            try self.save(other,changed:false)
                            incoming = other
                        } else {
                            self.blocked = true
                            throw Failure("Different notebooks. Use the shared copy or choose an empty folder for this one.")
                        }
                    }
                } else if self.known != nil || useRemote || fm.fileExists(atPath:target.deletingLastPathComponent().appendingPathComponent(".Coach-notebook.json.icloud").path) {
                    throw Failure("Download Coach-notebook.json in Files, then sync again.")
                }
                if incoming == nil && (self.pending || self.known == nil) {
                    try JSONEncoder().encode(book).write(to:target,options:.atomic)
                }
                self.known = (incoming ?? book).revision
                self.pending = false
                self.blocked = false
                UserDefaults.standard.set(self.known?.uuidString,forKey:"known")
                UserDefaults.standard.set(false,forKey:"pending")
            } catch { failure = error }
        }
        if let problem { throw problem }
        if let failure { throw failure }
        return incoming
    }
}
private extension String { var uuidValue: UUID? { UUID(uuidString:self) } }
