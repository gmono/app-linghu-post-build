import XCTest

// 只复现原生点击序列并采样；键盘未保持仍保留后续证据，不把诊断成功称为产品通过。
final class InputEventProbe: XCTestCase {
    func testObserveInputAndMask() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication(bundleIdentifier: "com.linghu.post")
        app.launchEnvironment["DYLD_INSERT_LIBRARIES"] = "@executable_path/input-event-probe.dylib"
        app.launch()
        defer { capture(app, "结束状态") }
        let create = app.buttons["新建HTML项目"].firstMatch
        XCTAssertTrue(create.waitForExistence(timeout: 35))
        Thread.sleep(forTimeInterval: 5)
        capture(app, "首页")
        // 仅本只读调查控制：原生AX曾返回1/3坐标，禁止乘比例修正或继续在错误坐标上点击。
        // 保存原现场后，只允许同包重启一次再比较；这不是冷启动验收，也不消除首次失败。
        if abs(app.windows.firstMatch.frame.width - app.frame.width) > 2 {
            recordCoordinates(app, "首次坐标异常")
            app.terminate()
            app.launch()
            XCTAssertTrue(create.waitForExistence(timeout: 35))
            Thread.sleep(forTimeInterval: 5)
            capture(app, "同包重启后首页")
        }
        recordCoordinates(app, "输入调查前坐标")
        XCTAssertEqual(app.windows.firstMatch.frame.width, app.frame.width, accuracy: 2, "原生AX与应用坐标仍不符，停止点击，不做比例绕过")
        create.tap()
        let expand = app.buttons["展开对话"].firstMatch
        XCTAssertTrue(expand.waitForExistence(timeout: 30))
        capture(app, "展开前原生命中框")
        let frame = expand.frame
        let bounds = XCTAttachment(string: "chatFrame=\(frame); appFrame=\(app.frame); hittable=\(expand.isHittable)")
        bounds.name = "聊天按钮原生范围"; bounds.lifetime = .keepAlways; add(bounds)
        XCTAssertEqual(frame.width, 44, accuracy: 1, "原生AX宽度须匹配真实按钮")
        XCTAssertEqual(frame.height, 44, accuracy: 1, "原生AX高度须匹配真实按钮")
        XCTAssertTrue(app.frame.contains(CGPoint(x: frame.midX, y: frame.midY)), "聊天按钮原生范围中心仍在窗口外，不以边缘点击绕过")
        expand.tap()
        let collapse = app.buttons["收起对话"].firstMatch
        XCTAssertTrue(collapse.waitForExistence(timeout: 15))
        collapse.tap()
        XCTAssertTrue(expand.waitForExistence(timeout: 15))
        expand.tap()
        let input = app.textViews.firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 15))
        capture(app, "首次输入前")
        input.tap()
        observe(app, "首次输入后")
        // 相同用户路径再观察一次，便于判断是否仅发生于第一次键盘动画。
        if expand.exists && expand.isHittable { expand.tap() }
        XCTAssertTrue(input.waitForExistence(timeout: 15))
        input.tap()
        observe(app, "再次输入后")
    }
    private func observe(_ app: XCUIApplication, _ name: String) {
        var samples = [[String: Any]]()
        let end = Date().addingTimeInterval(10)
        repeat {
            let keyboard = app.keyboards.firstMatch
            let exists = keyboard.exists
            let rect = exists ? keyboard.frame : .zero
            samples.append(["time": Date().timeIntervalSince1970, "keyboard": exists,
                "frame": [rect.minX, rect.minY, rect.width, rect.height],
                // aria-modal可能使外层导航按钮退出AX树，按钮缺失不能代表面板已关闭；实际状态以JS data-panel为准。
                "collapseButtonAccessible": app.buttons["收起对话"].firstMatch.exists])
            Thread.sleep(forTimeInterval: 0.5)
        } while Date() < end
        let data = try! JSONSerialization.data(withJSONObject: samples, options: .prettyPrinted)
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = name + "-系统键盘采样"; attachment.lifetime = .keepAlways; add(attachment)
        capture(app, name)
    }
    private func capture(_ app: XCUIApplication, _ name: String) {
        let tree = XCTAttachment(string: app.debugDescription)
        tree.name = name + "-原生层级"; tree.lifetime = .keepAlways; add(tree)
        // 首轮在系统截图请求超时，尚未执行手势；本专项只采集事件与层级，避免截图阻断输入调查。
        // 正式UI验收仍由原有iphone-launch流程保留系统截图，不能用本探针替代。
    }
    private func recordCoordinates(_ app: XCUIApplication, _ name: String) {
        let frame = app.frame, window = app.windows.firstMatch.frame
        let value: [String: Any] = ["time": Date().timeIntervalSince1970,
            "application": [frame.minX, frame.minY, frame.width, frame.height],
            "window": [window.minX, window.minY, window.width, window.height],
            "productAcceptance": false]
        let data = try! JSONSerialization.data(withJSONObject: value, options: .prettyPrinted)
        let item = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        item.name = name; item.lifetime = .keepAlways; add(item)
    }
}
