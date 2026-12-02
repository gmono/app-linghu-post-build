import XCTest

// 复用原项目的独立 XCTest 宿主；不向应用中注入网页测试接口。
final class IphoneUITests: XCTestCase {
    private var inspectedApp: XCUIApplication?

    override func tearDownWithError() throws {
        if let app = inspectedApp { capture(app, "结束状态") }
        try super.tearDownWithError()
    }

    func testProjectNavigationAndMobileLayouts() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication(bundleIdentifier: "com.linghu.post")
        inspectedApp = app
        let launchTime = Date().timeIntervalSince1970 * 1000
        app.launch()
        // 真正调用 iOS Rust 插件并接收本机虚拟 Responses 的 thinking/text/completed。
        waitForDiagnostic("iOS Agent 配置与流式权限") { value in
            guard let agent = value["agent"] as? [String: Any] else { return false }
            return agent["success"] as? Bool == true && (agent["time"] as? Double ?? 0) >= launchTime
        }
        for (index, label) in ["新建HTML项目", "新建模板项目", "新建直接绘图"].enumerated() {
            let create = app.buttons[label].firstMatch
            ready(create, label)
            let bounds = app.frame
            XCTAssertTrue(bounds.contains(create.frame), "创建入口超出屏幕")
            XCTAssertGreaterThanOrEqual(create.frame.height, 44)
            capture(app, "首页-" + label)
            create.tap()
            capture(app, "点击创建后-" + label)
            let back = app.buttons["返回首页"].firstMatch
            ready(back, "编辑器返回")
            capture(app, "编辑器-" + label)
            let expand = app.buttons["展开对话"].firstMatch
            if expand.exists && expand.isHittable { expand.tap() }
            let collapse = app.buttons["收起对话"].firstMatch
            ready(collapse, "收起对话")
            collapse.tap()
            ready(expand, "展开对话")
            expand.tap()
            let input = app.textViews.firstMatch
            ready(input, "对话输入")
            input.tap()
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10), "没有弹出真实系统键盘")
            input.typeText("keyboard check")
            waitForDiagnostic("键盘避让与全屏预览稳定") { ($0["keyboardPaths"] as? [String])?.count == index + 1 }
            capture(app, "系统键盘-" + label)
            // 切换语音入口关闭键盘，不调用系统识别或伪造语音结果。
            app.buttons["切换按住说话"].firstMatch.tap()
            app.buttons["切换文字输入"].firstMatch.tap()
            let chat = app.buttons["切换为对话主界面"].firstMatch
            ready(chat, "切换为对话主界面")
            chat.tap()
            let maximize = app.buttons["最大化预览"].firstMatch
            ready(maximize, "悬浮预览最大化")
            let drag = app.buttons["拖动预览浮窗"].firstMatch
            ready(drag, "浮窗拖动把手")
            let beforeDrag = maximize.frame
            let start = drag.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            let end = start.withOffset(CGVector(dx: -60, dy: -90))
            start.press(forDuration: 0.1, thenDragTo: end)
            XCTAssertLessThan(maximize.frame.minX, beforeDrag.minX - 20, "浮窗未随实际拖动横向移动")
            XCTAssertLessThan(maximize.frame.minY, beforeDrag.minY - 20, "浮窗未随实际拖动纵向移动")
            input.tap()
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
            let floatingReady = expectation(for: NSPredicate { _, _ in
                maximize.frame.maxY <= app.keyboards.firstMatch.frame.minY
            }, evaluatedWith: maximize)
            XCTAssertEqual(XCTWaiter.wait(for: [floatingReady], timeout: 10), .completed, "键盘挡住了悬浮预览的操作栏")
            capture(app, "对话主界面系统键盘-" + label)
            app.buttons["切换按住说话"].firstMatch.tap()
            app.buttons["切换文字输入"].firstMatch.tap()
            capture(app, "对话与悬浮预览-" + label)
            maximize.tap()
            let voice = app.buttons["切换按住说话"].firstMatch
            ready(voice, "语音入口")
            voice.tap()
            ready(app.buttons["按住说话"].firstMatch, "按住说话按钮")
            // 只验证入口，不以模拟器入口检查冒充物理手机系统转写通过。
            app.buttons["切换文字输入"].firstMatch.tap()
            ready(back, "返回首页")
            back.tap()
            ready(app.buttons["新建HTML项目"].firstMatch, "返回后的创建入口")
            XCTAssertEqual(app.state, .runningForeground)
        }
        waitForDiagnostic("手机底栏与键盘布局检查") { ($0["layoutErrors"] as? [Any])?.isEmpty == true }
        capture(app, "完成三类项目往返")
        XCUIDevice.shared.orientation = .landscapeLeft
        ready(app.buttons["新建HTML项目"].firstMatch, "横屏独立创建入口")
        XCTAssertFalse(app.buttons["切换为对话主界面"].exists)
        capture(app, "独立宽屏布局")
        XCUIDevice.shared.orientation = .portrait
        ready(app.buttons["新建HTML项目"].firstMatch, "恢复手机布局")
    }

    private func waitForDiagnostic(_ name: String, check: @escaping ([String: Any]) -> Bool) {
        let deadline = Date().addingTimeInterval(25)
        while Date() < deadline {
            let done = expectation(description: name)
            var valid = false
            URLSession.shared.dataTask(with: URL(string: "http://127.0.0.1:9394/status")!) { data, _, _ in
                if let data = data, let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { valid = check(value) }
                done.fulfill()
            }.resume()
            wait(for: [done], timeout: 5)
            if valid { return }
            Thread.sleep(forTimeInterval: 0.2)
        }
        XCTFail("原生运行证据未通过：" + name)
    }

    private func ready(_ element: XCUIElement, _ name: String) {
        let condition = expectation(for: NSPredicate { _, _ in
            element.exists && element.isEnabled && element.isHittable
        }, evaluatedWith: element)
        let result = XCTWaiter.wait(for: [condition], timeout: 30)
        if result != .completed, let app = inspectedApp { capture(app, "失败-" + name) }
        XCTAssertEqual(result, .completed, "原生交互不可用：" + name)
    }

    private func capture(_ app: XCUIApplication, _ name: String) {
        let hierarchy = XCTAttachment(string: app.debugDescription)
        hierarchy.name = name + "-原生层级"
        hierarchy.lifetime = .keepAlways
        add(hierarchy)
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
