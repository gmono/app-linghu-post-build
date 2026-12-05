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
        create.tap()
        let expand = app.buttons["展开对话"].firstMatch
        XCTAssertTrue(expand.waitForExistence(timeout: 30))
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
                "expanded": app.buttons["收起对话"].firstMatch.exists])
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
}
