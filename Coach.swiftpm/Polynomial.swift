import Foundation

struct Polynomial {
    var a:[Double]
    func at(_ x:Double) -> Double { a.reversed().reduce(0){$0*x+$1} }
    var slope:Polynomial {
        let values = a.indices.dropFirst().map { Double($0)*a[$0] }
        return Polynomial(a:values.isEmpty ? [0] : values)
    }
    var integral:Polynomial { Polynomial(a:[0]+a.indices.map { a[$0]/Double($0+1) }) }
    var description:String {
        var terms:[String] = []
        for i in a.indices.reversed() where a[i] != 0 {
            let sign = a[i] < 0 ? (terms.isEmpty ? "-" : " - ") : (terms.isEmpty ? "" : " + ")
            let value = abs(a[i])
            let coefficient = i > 0 && value == 1 ? "" : String(format:"%.10g",value)
            terms.append(sign+coefficient+(i == 0 ? "" : i == 1 ? "x" : "x^"+String(i)))
        }
        return terms.isEmpty ? "0" : terms.joined()
    }
    func plus(_ b:Polynomial,sign:Double = 1) -> Polynomial {
        var out = a
        for i in b.a.indices {
            if out.count == i { out.append(0) }
            out[i] += sign*b.a[i]
        }
        return Polynomial(a:out)
    }
    func times(_ b:Polynomial) throws -> Polynomial {
        guard a.count+b.a.count <= 34 else { throw Failure("Maximum degree 32.") }
        var out = Array(repeating:0.0,count:a.count+b.a.count-1)
        for i in a.indices { for j in b.a.indices { out[i+j] += a[i]*b.a[j] } }
        return Polynomial(a:out)
    }
    static func parse(_ raw:String) throws -> Polynomial {
        guard raw.count <= 250 else { throw Failure("Use up to 250 characters.") }
        let chars = Array(raw.lowercased().replacingOccurrences(of:"²",with:"^2").replacingOccurrences(of:"³",with:"^3").replacingOccurrences(of:"−",with:"-").replacingOccurrences(of:"×",with:"*").filter{!$0.isWhitespace})
        var index = 0
        func take(_ c:Character) -> Bool {
            guard index < chars.count,chars[index] == c else { return false }
            index += 1
            return true
        }
        let invalid = Failure("Use numbers, x, parentheses, + − * / and powers 0–32. Divide only by nonzero constants.")
        func factor() throws -> Polynomial {
            if take("-") { return try Polynomial(a:[-1]).times(factor()) }
            if take("+") { return try factor() }
            var p:Polynomial
            if take("(") { p = try sum(); guard take(")") else { throw invalid } }
            else if take("x") { p = Polynomial(a:[0,1]) }
            else {
                let start = index
                while index < chars.count && (chars[index].isNumber || chars[index] == ".") { index += 1 }
                guard let n = Double(String(chars[start..<index])),n.isFinite else { throw invalid }
                p = Polynomial(a:[n])
            }
            if take("^") {
                let start = index
                while index < chars.count && chars[index].isNumber { index += 1 }
                guard let exponent = Int(String(chars[start..<index])), (0...32).contains(exponent) else { throw invalid }
                let base = p
                p = Polynomial(a:[1])
                for _ in 0..<exponent { p = try p.times(base) }
            }
            return p
        }
        func product() throws -> Polynomial {
            var p = try factor()
            while index < chars.count {
                if take("*") || (index < chars.count && (chars[index] == "x" || chars[index] == "(")) { p = try p.times(factor()) }
                else if take("/") {
                    let divisor = try factor()
                    guard divisor.a.count == 1,divisor.a[0] != 0 else { throw invalid }
                    p = Polynomial(a:p.a.map{$0/divisor.a[0]})
                } else { break }
            }
            return p
        }
        func sum() throws -> Polynomial {
            var p = try product()
            while index < chars.count {
                if take("+") { p = try p.plus(product()) }
                else if take("-") { p = try p.plus(product(),sign:-1) }
                else { break }
            }
            return p
        }
        let p = try sum()
        guard index == chars.count,p.a.allSatisfy({$0.isFinite}) else { throw invalid }
        return p
    }
    static func check(_ text:String) -> String {
        let sides = text.split(separator:"=",omittingEmptySubsequences:false)
        guard sides.count == 2,let a = try? parse(String(sides[0])),let b = try? parse(String(sides[1])) else { return "" }
        let diff = a.plus(b,sign:-1)
        return "Polynomial check (floating point): left minus right = "+diff.description+". This may be an equation to solve, not an identity."
    }
}
