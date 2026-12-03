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
        // workflow已冷启动并连续观察45秒；接续同一实例，保留首次创建前的真实导航状态。
        XCTAssertTrue([XCUIApplication.State.runningForeground, .runningBackground, .runningBackgroundSuspended].contains(app.state), "交接的当前应用已经退出，不能以另一次启动替代")
        app.activate()
        // 配置事件必须来自这次已记录的启动，不能复用上一个安装/启动的成功。
        waitForDiagnostic("iOS Agent 配置与流式权限") { value in
            guard let agent = value["agent"] as? [String: Any], let launch = value["launch"] as? [String: Any] else { return false }
            return launch["stage"] as? String == "ascii-permissions" && launch["bundle"] as? String == "com.linghu.post"
                && (launch["pid"] as? Int ?? 0) > 0 && agent["success"] as? Bool == true
                && (agent["time"] as? Double ?? 0) >= (launch["time"] as? Double ?? .infinity)
        }
        for (index, label) in ["新建HTML项目", "新建模板项目", "新建直接绘图"].enumerated() {
            let create = app.buttons[label].firstMatch
            ready(create, label)
            let bounds = app.frame
            let home = app.buttons["首页"].firstMatch
            ready(home, "首页底栏")
            XCTAssertGreaterThanOrEqual(home.frame.maxY, bounds.maxY - 48, "首页底栏没有到达整屏底部安全区")
            XCTAssertTrue(bounds.contains(create.frame), "创建入口超出屏幕")
            XCTAssertGreaterThanOrEqual(create.frame.height, 44)
            capture(app, "首页-" + label)
            create.tap()
            capture(app, "点击创建后-" + label)
            let back = app.buttons["返回首页"].firstMatch
            ready(back, "编辑器返回")
            capture(app, "编辑器-" + label)
            let expand = app.buttons["展开对话"].firstMatch
            // 不跳过不可命中的按钮，否则会把展开失败误报为下一步收起失败。
            ready(expand, "展开对话")
            XCTAssertTrue(app.frame.contains(expand.frame), "聊天按钮超出屏幕")
            XCTAssertGreaterThanOrEqual(expand.frame.width, 44)
            XCTAssertGreaterThanOrEqual(expand.frame.height, 44)
            expand.tap()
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
            beginKeyboardDismissal("preview")
            tapWhenReady(app.buttons["切换按住说话"].firstMatch, "键盘切换语音入口")
            tapWhenReady(app.buttons["切换文字输入"].firstMatch, "键盘收起后恢复文字输入")
            let chat = app.buttons["最大化对话"].firstMatch
            ready(chat, "面板内最大化对话")
            chat.tap()
            let maximize = app.buttons["最大化预览"].firstMatch
            ready(maximize, "悬浮预览最大化")
            let drag = app.buttons["拖动预览浮窗"].firstMatch
            ready(drag, "整个悬浮预览拖动面")
            let beforeDrag = maximize.frame
            let start = drag.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            let end = start.withOffset(CGVector(dx: -220, dy: -90))
            start.press(forDuration: 0.1, thenDragTo: end)
            XCTAssertLessThan(maximize.frame.minX, beforeDrag.minX - 80, "浮窗未贴靠左侧屏幕边缘")
            XCTAssertLessThan(maximize.frame.minY, beforeDrag.minY - 20, "浮窗未随实际拖动纵向移动")
            input.tap()
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
            let floatingReady = expectation(for: NSPredicate { _, _ in
                maximize.frame.maxY <= app.keyboards.firstMatch.frame.minY
            }, evaluatedWith: maximize)
            XCTAssertEqual(XCTWaiter.wait(for: [floatingReady], timeout: 10), .completed, "键盘挡住了悬浮预览的操作栏")
            waitForDiagnostic("两种模式键盘响应均不缩放预览") { ($0["keyboardCases"] as? [String])?.count == (index + 1) * 2 }
            capture(app, "对话主界面系统键盘-" + label)
            beginKeyboardDismissal("chat")
            tapWhenReady(app.buttons["切换按住说话"].firstMatch, "全屏对话切换语音入口")
            tapWhenReady(app.buttons["切换文字输入"].firstMatch, "全屏对话恢复文字输入")
            capture(app, "对话与悬浮预览-" + label)
            maximize.tap()
            ready(app.buttons["关闭对话面板"].firstMatch, "返回对话浮层")
            let voice = app.buttons["切换按住说话"].firstMatch
            ready(voice, "语音入口")
            voice.tap()
            ready(app.buttons["按住说话"].firstMatch, "按住说话按钮")
            // 只验证入口，不以模拟器入口检查冒充物理手机系统转写通过。
            tapWhenReady(app.buttons["切换文字输入"].firstMatch, "浮层恢复文字输入")
            ready(back, "返回首页")
            back.tap()
            ready(app.buttons["新建HTML项目"].firstMatch, "返回后的创建入口")
            XCTAssertEqual(app.state, .runningForeground)
        }
        waitForDiagnostic("手机底栏与键盘布局检查") { ($0["layoutErrors"] as? [Any])?.isEmpty == true }
        capture(app, "完成三类项目往返")
        // 冻结的 iPhone plist 仅声明竖屏，不把无法实际旋转的模拟器截图称为横屏验收。
    }

    private func beginKeyboardDismissal(_ mode: String) {
        let done = expectation(description: "记录主动收键盘阶段")
        var accepted = false
        var request = URLRequest(url: URL(string: "http://127.0.0.1:9394/events")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try! JSONSerialization.data(withJSONObject: ["type": "native-keyboard-dismissal", "mode": mode])
        request.timeoutInterval = 3
        let task = URLSession.shared.dataTask(with: request) { _, response, _ in
            accepted = (response as? HTTPURLResponse)?.statusCode == 204
            done.fulfill()
        }
        task.resume()
        XCTAssertEqual(XCTWaiter.wait(for: [done], timeout: 4), .completed)
        XCTAssertTrue(accepted, "只有键盘持续稳定通过后才能主动结束输入阶段")
    }

    private func waitForDiagnostic(_ name: String, check: @escaping ([String: Any]) -> Bool) {
        let deadline = Date().addingTimeInterval(25)
        while Date() < deadline {
            let done = expectation(description: name)
            var valid = false
            var request = URLRequest(url: URL(string: "http://127.0.0.1:9394/status")!)
            request.timeoutInterval = 2
            let task = URLSession.shared.dataTask(with: request) { data, _, _ in
                if let data = data, let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { valid = check(value) }
                done.fulfill()
            }
            task.resume()
            let received = XCTWaiter.wait(for: [done], timeout: 3) == .completed
            if !received { task.cancel() }
            if received && valid { return }
            Thread.sleep(forTimeInterval: 0.2)
        }
        XCTFail("原生运行证据未通过：" + name)
    }

    private func tapWhenReady(_ element: XCUIElement, _ name: String) {
        // WebKit 在布局/输入模式转换后异步更新可访问树；逐个等待目标按钮可交互。
        ready(element, name)
        element.tap()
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
