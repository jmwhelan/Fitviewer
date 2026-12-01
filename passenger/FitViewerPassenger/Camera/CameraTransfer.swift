import Foundation

/// A single bounded, cancellable camera request. All response and file work runs on
/// the URLSession's serial delegate queue; the lock covers request start and cancellation.
final class CameraTransfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let limit: Int
    private let destination: URL?
    private let lock = NSLock()
    private var cancelled = false
    private var task: URLSessionDataTask?
    private var continuation: CheckedContinuation<Data, Error>?
    private var failure: Error?
    private var received = 0
    private var file: FileHandle?
    private var data = Data()

    private init(limit: Int, destination: URL?) {
        self.limit = limit
        self.destination = destination
    }

    static func fetch(_ url: URL, limit: Int, timeout: TimeInterval, destination: URL? = nil) async throws -> Data {
        guard url.scheme == "http", url.host == CameraClient.host, url.port == nil,
              url.user == nil, url.password == nil, url.fragment == nil else { throw CameraError.invalidReply }
        if let destination {
            let keys: Set<URLResourceKey> = [.volumeAvailableCapacityForImportantUsageKey]
            let capacity = try destination.deletingLastPathComponent().resourceValues(forKeys: keys)
            guard let free = capacity.volumeAvailableCapacityForImportantUsage,
                  free > Int64(limit) + 64 * 1024 * 1024 else { throw CameraError.tooLarge }
        }
        let transfer = CameraTransfer(limit: limit, destination: destination)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = min(timeout, 8)
        configuration.timeoutIntervalForResource = timeout
        configuration.allowsCellularAccess = false
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        let session = URLSession(configuration: configuration, delegate: transfer, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                transfer.begin(session.dataTask(with: request), continuation: continuation)
            }
        } onCancel: {
            transfer.cancel()
        }
    }

    private func begin(_ task: URLSessionDataTask, continuation: CheckedContinuation<Data, Error>) {
        lock.lock()
        guard !cancelled else {
            lock.unlock()
            task.cancel()
            continuation.resume(throwing: CancellationError())
            return
        }
        self.continuation = continuation
        self.task = task
        task.resume()
        lock.unlock()
    }

    private func cancel() {
        lock.lock()
        cancelled = true
        let current = task
        lock.unlock()
        current?.cancel()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.url?.host == CameraClient.host,
              http.value(forHTTPHeaderField: "Content-Encoding").map({ $0.lowercased() == "identity" }) != false else {
            failure = CameraError.unavailable
            completionHandler(.cancel)
            return
        }
        guard http.expectedContentLength <= Int64(limit) else {
            failure = CameraError.tooLarge
            completionHandler(.cancel)
            return
        }
        if let destination {
            let attributes: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.complete]
            guard FileManager.default.createFile(atPath: destination.path, contents: nil, attributes: attributes),
                  let target = try? FileHandle(forWritingTo: destination) else {
                failure = CameraError.unavailable
                completionHandler(.cancel)
                return
            }
            file = target
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive chunk: Data) {
        guard failure == nil else { return }
        guard chunk.count <= limit - received else {
            failure = CameraError.tooLarge
            dataTask.cancel()
            return
        }
        received += chunk.count
        do {
            if let file { try file.write(contentsOf: chunk) } else { data.append(chunk) }
        } catch {
            failure = error
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        try? file?.close()
        file = nil
        lock.lock()
        let reply = continuation
        let stopped = cancelled
        continuation = nil
        self.task = nil
        lock.unlock()
        guard let reply else { return }
        if stopped { reply.resume(throwing: CancellationError()) }
        else if let failure { reply.resume(throwing: failure) }
        else if error != nil { reply.resume(throwing: CameraError.unavailable) }
        else if received == 0 { reply.resume(throwing: CameraError.invalidReply) }
        else { reply.resume(returning: data) }
    }
}
