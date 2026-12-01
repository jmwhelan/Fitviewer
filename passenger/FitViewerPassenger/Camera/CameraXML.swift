import Foundation

final class CameraXML: NSObject, XMLParserDelegate {
    final class Node {
        let name: String
        private var value = ""
        fileprivate(set) var children: [Node] = []
        var text: String { value.trimmingCharacters(in: .whitespacesAndNewlines) }

        init(_ name: String) { self.name = name.uppercased() }

        fileprivate func append(_ text: String) -> Bool {
            guard value.utf8.count + text.utf8.count <= 4096 else { return false }
            value += text
            return true
        }

        func field(_ field: String) throws -> String? {
            let matches = children.filter { $0.name == field }
            guard matches.count <= 1, matches.first?.children.isEmpty != false else {
                throw CameraError.invalidReply
            }
            return matches.first?.text
        }
    }

    private var root: Node?
    private var stack: [Node] = []
    private var count = 0
    private var invalid = false

    static func parse(_ data: Data) throws -> Node {
        guard data.count <= 4 * 1024 * 1024, let text = String(data: data, encoding: .utf8),
              !text.contains("\0"), !text.contains("<!DOCTYPE"), !text.contains("<!ENTITY") else {
            throw CameraError.invalidReply
        }
        let delegate = CameraXML()
        let parser = XMLParser(data: data)
        parser.shouldResolveExternalEntities = false
        parser.delegate = delegate
        guard parser.parse(), !delegate.invalid, delegate.stack.isEmpty, let root = delegate.root else {
            throw CameraError.invalidReply
        }
        return root
    }

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                qualifiedName: String?, attributes attributeDict: [String: String]) {
        count += 1
        guard count <= 50000, stack.count < 16, root == nil || !stack.isEmpty else {
            invalid = true
            parser.abortParsing()
            return
        }
        let node = Node(elementName)
        if let parent = stack.last { parent.children.append(node) } else { root = node }
        stack.append(node)
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        if let node = stack.last, !node.append(string) {
            invalid = true
            parser.abortParsing()
        }
    }

    func parser(_ parser: XMLParser, foundCDATA CDATABlock: Data) {
        guard let value = String(data: CDATABlock, encoding: .utf8) else {
            invalid = true
            parser.abortParsing()
            return
        }
        self.parser(parser, foundCharacters: value)
    }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName: String?) {
        _ = stack.popLast()
    }
}
