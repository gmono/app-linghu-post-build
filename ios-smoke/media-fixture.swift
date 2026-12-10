import Foundation
import AVFoundation
import CoreVideo
import CoreGraphics

// 仅CI测试夹具：由宿主AVFoundation实际编码，前半红色、后半蓝色；不放入正式程序。
let directory = CommandLine.arguments[1]
try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
let destination = URL(fileURLWithPath: directory).appendingPathComponent("video.mp4")
try? FileManager.default.removeItem(at: destination)
let writer = try AVAssetWriter(outputURL: destination, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: 320, AVVideoHeightKey: 240,
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 500_000, AVVideoMaxKeyFrameIntervalKey: 15],
])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
    kCVPixelBufferWidthKey as String: 320, kCVPixelBufferHeightKey as String: 240,
    kCVPixelBufferCGImageCompatibilityKey as String: true,
    kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
])
writer.add(input)
guard writer.startWriting() else { fatalError("测试视频无法开始编码：\(String(describing: writer.error))") }
writer.startSession(atSourceTime: .zero)
for index in 0..<900 {
    let until = Date().addingTimeInterval(20)
    while !input.isReadyForMoreMediaData && Date() < until { Thread.sleep(forTimeInterval: 0.005) }
    guard input.isReadyForMoreMediaData, writer.status == .writing else { fatalError("测试视频编码背压超时：\(String(describing: writer.error))") }
    var buffer: CVPixelBuffer?
    guard CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &buffer) == kCVReturnSuccess, let frame = buffer else { fatalError("无法分配测试帧") }
    CVPixelBufferLockBaseAddress(frame, [])
    let context = CGContext(data: CVPixelBufferGetBaseAddress(frame), width: 320, height: 240,
        bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(frame), space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue)!
    context.setFillColor(index < 300 ? CGColor(red: 1, green: 0, blue: 0, alpha: 1) : CGColor(red: 0, green: 0, blue: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: 320, height: 240))
    CVPixelBufferUnlockBaseAddress(frame, [])
    guard adaptor.append(frame, withPresentationTime: CMTime(value: Int64(index), timescale: 30)) else { fatalError("测试帧编码失败：\(String(describing: writer.error))") }
}
input.markAsFinished()
writer.endSession(atSourceTime: CMTime(value: 30, timescale: 1))
let completed = DispatchSemaphore(value: 0)
writer.finishWriting { completed.signal() }
guard completed.wait(timeout: .now() + 30) == .success, writer.status == .completed else { fatalError("测试视频封装失败：\(String(describing: writer.error))") }
print("测试MP4编码完成：320×240、30秒、900帧")
