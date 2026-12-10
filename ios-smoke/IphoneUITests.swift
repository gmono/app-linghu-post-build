import XCTest

// 复用原项目的独立 XCTest 宿主；不向应用中注入网页测试接口。
final class IphoneUITests: XCTestCase {
    private var inspectedApp: XCUIApplication?
    private var coverageToken = ""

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
        waitForDiagnostic("原生UI虚拟提供商就绪") { value in
            let ready = (value["coverage"] as? [String: Any])?["ready"] as? [String: Any]
            let launch = value["launch"] as? [String: Any]
            return ready?["success"] as? Bool == true && (ready?["time"] as? Double ?? 0) >= (launch?["time"] as? Double ?? .infinity)
        }
        waitForHomePage()
        for (index, label) in ["新建HTML项目", "新建模板项目", "新建直接绘图", "新建Designer"].enumerated() {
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
            let keyboardProbe = "keyboard check"
            input.typeText(keyboardProbe)
            // 保持同一次焦点与尾部光标清理探针；重新挂载输入后光标可能回到开头。
            input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: keyboardProbe.count))
            waitForDiagnostic("键盘避让与全屏预览稳定") { ($0["keyboardPaths"] as? [String])?.count == index + 1 }
            capture(app, "系统键盘-" + label)
            // 切换语音入口关闭键盘，不调用系统识别或伪造语音结果。
            beginKeyboardDismissal("preview")
            tapWhenReady(app.buttons["切换按住说话"].firstMatch, "键盘切换语音入口")
            tapWhenReady(app.buttons["切换文字输入"].firstMatch, "键盘收起后恢复文字输入")
            runAgentCoverage(app, mode: "preview")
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
            runAgentCoverage(app, mode: "chat")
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
            // pathname先变而Ionic仍在退出动画；过早查询WKWebView AX命中会直接抛异常。
            // 使用包内既有只读ui-state确认编辑页退出，再保留原生isHittable断言和实际tap。
            waitForHomePage()
            ready(app.buttons["新建HTML项目"].firstMatch, "返回后的创建入口")
            XCTAssertEqual(app.state, .runningForeground)
        }
        waitForDiagnostic("手机底栏与键盘布局检查") { ($0["layoutErrors"] as? [Any])?.isEmpty == true }
        waitForDiagnostic("四类两布局九场景无遗漏") { value in
            guard let coverage = value["coverage"] as? [String: Any], let records = coverage["records"] as? [[String: Any]], let requests = coverage["requests"] as? [[String: Any]] else { return false }
            return records.count == 72 && requests.count == 104 && (coverage["errors"] as? [Any])?.isEmpty == true
        }
        capture(app, "完成四类项目与完整Agent场景")
        // 冻结的 iPhone plist 仅声明竖屏，不把无法实际旋转的模拟器截图称为横屏验收。
    }

    private func runAgentCoverage(_ app: XCUIApplication, mode: String) {
        startScene(app, name: "normal", mode: mode)
        stage("waiting"); ui("等待响应") { $0["activity"] as? String == "waiting" }; release("waiting")
        stage("thinking-half"); ui("分段思考") { ($0["thinkingLength"] as? Int ?? 0) > 0 }; release("thinking-half")
        stage("thinking-full")
        ui("折叠思考渐隐定高") { ($0["thinkingHeight"] as? Int ?? 0) == 72 && ($0["thinkingMask"] as? String ?? "").contains("gradient") }
        tapWhenReady(lastButton(app, "展开思考内容"), "展开流式思考")
        ui("思考全文展开") { $0["thinkingExpanded"] as? Bool == true && ($0["thinkingHeight"] as? Int ?? 0) > 72 }
        tapWhenReady(app.buttons["收起思考内容"].firstMatch, "收起流式思考")
        capture(app, "原生思考-" + mode)
        release("thinking-full")
        stage("running"); ui("工具执行中") { self.hasTool($0, "web_search", "running") }; release("running")
        stage("parameters-half"); ui("参数未完即显示卡片") { self.hasTool($0, "read_project", "receiving") }
        let parameter = lastButton(app, "read_project · 接收参数 · 展开详情")
        reveal(parameter, app); parameter.tap()
        ui("接收参数可展开") { self.tool($0, "read_project")["expanded"] as? Bool == true && (self.tool($0, "read_project")["argumentLength"] as? Int ?? 0) > 0 }
        release("parameters-half"); stage("parameters-full")
        ui("接收完整参数") { (self.tool($0, "read_project")["argumentLength"] as? Int ?? 0) > 70 }
        let close = lastButton(app, "read_project · 接收参数 · 收起详情")
        reveal(close, app); close.tap(); release("parameters-full")
        XCTAssertTrue(app.staticTexts["资源不存在或已删除，不能授权"].firstMatch.waitForExistence(timeout: 10), "未知资源必须在授权弹窗中明确提示")
        let allow = app.buttons["允许读取"].firstMatch
        XCTAssertTrue(allow.waitForExistence(timeout: 10), "资源授权弹窗缺少允许按钮")
        XCTAssertFalse(allow.isEnabled, "不存在的资源不能授权读取")
        tapWhenReady(app.buttons["拒绝资源访问"].firstMatch, "拒绝未授权资源访问")
        stage("text-half")
        ui("真实工具结果与正文流") { self.hasTool($0, "read_project", "completed") && self.hasTool($0, "get_snapshot", "completed") && self.hasTool($0, "read_resource", "failed") && $0["text"] as? String == "第一段回复。" }
        let failed = lastButton(app, "read_resource · 失败 · 展开详情")
        reveal(failed, app); failed.tap()
        ui("失败工具参数与结果可展开") { self.tool($0, "read_resource")["hasResult"] as? Bool == true }
        release("text-half"); stage("text-full")
        ui("正文逐段显示") { $0["text"] as? String == "第一段回复。第二段回复。" }
        release("text-full"); finished("第一段回复。第二段回复。")
        capture(app, "原生工具与正文-" + mode)
        record("normal", mode)
        for (name, phase) in [("stop-thinking", "thinking-half"), ("stop-parameters", "parameters-half"), ("stop-running", "running"), ("stop-text", "text-half")] {
            startScene(app, name: name, mode: mode); stage(phase)
            ui("停止前确有活动") { $0["stoppable"] as? Bool == true }
            tapWhenReady(app.buttons["停止当前生成"].firstMatch, "停止当前生成")
            ui("停止后清理活动与工具终态") { state in
                state["stoppable"] as? Bool == false && !(state["tools"] as? [[String: Any]] ?? []).contains { ["receiving", "running"].contains($0["status"] as? String ?? "") }
            }
            record(name, mode)
        }
        startScene(app, name: "interrupt-old", mode: mode); stage("thinking-half")
        startScene(app, name: "plain", mode: mode); finished("无思考的直接回复")
        ui("无思考不补造思考区") { ($0["thinkingLabel"] as? String ?? "").isEmpty }; record("interrupt", mode)
        startScene(app, name: "error", mode: mode)
        ui("鉴权错误明确结束") { state in
            state["stoppable"] as? Bool == false && ((state["error"] as? String ?? "").contains("HTTP 401") || (state["text"] as? String ?? "").contains("HTTP 401"))
        }; record("error", mode)
        startScene(app, name: "retry", mode: mode); stage("retry-fragment")
        ui("断流前片段可见") { $0["text"] as? String == "失败尝试不得重复保留" }; release("retry-fragment")
        ui("固定间隔重试状态可见") { $0["activity"] as? String == "retrying" }
        finished("重连后的唯一正文"); record("retry", mode)
        startScene(app, name: "summary", mode: mode); finished("摘要场景完成")
        ui("结束摘要不伪造耗时") { $0["thinkingLabel"] as? String == "思考已完成" }; record("summary", mode)
    }

    private func lastButton(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        let matches = app.buttons.matching(identifier: label)
        XCTAssertTrue(matches.firstMatch.waitForExistence(timeout: 10))
        return matches.element(boundBy: max(0, matches.count - 1))
    }
    private func tool(_ ui: [String: Any], _ name: String) -> [String: Any] {
        (ui["tools"] as? [[String: Any]] ?? []).first { $0["name"] as? String == name } ?? [:]
    }
    private func hasTool(_ ui: [String: Any], _ name: String, _ status: String) -> Bool { tool(ui, name)["status"] as? String == status }
    private func ui(_ name: String, check: @escaping ([String: Any]) -> Bool) {
        waitForDiagnostic(name) { value in
            guard let state = (value["coverage"] as? [String: Any])?["ui"] as? [String: Any] else { return false }
            return state["token"] as? String == self.coverageToken && check(state)
        }
    }
    private func stage(_ name: String) { waitForDiagnostic("提供商阶段 " + name) { ($0["coverage"] as? [String: Any])?["stage"] as? String == name } }
    private func release(_ name: String) { _ = post("release", ["stage": name]) }
    private func record(_ name: String, _ mode: String) { _ = post("record", ["scenario": name, "mode": mode, "token": coverageToken, "passed": true]) }
    private func finished(_ text: String) { ui("结束并移除生成状态") { $0["stoppable"] as? Bool == false && $0["text"] as? String == text } }
    private func startScene(_ app: XCUIApplication, name: String, mode: String) {
        coverageToken = post("start", ["name": name, "mode": mode])["token"] as? String ?? ""
        XCTAssertFalse(coverageToken.isEmpty)
        let input = app.textViews.firstMatch; ready(input, "场景输入")
        input.tap()
        // 先等真实键盘和本输入区域稳定，避免在WK输入模式/布局转换期间投递整段文字。
        // 保留输入后逐字相等的断言，不以结束截图中的迟到正确值冒充通过。
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10), "场景输入没有弹出真实系统键盘")
        waitForInputKeyboard()
        let previous = input.value as? String ?? ""
        XCTAssertTrue(previous.isEmpty || previous == input.placeholderValue, "场景开始前输入有残留：" + previous)
        input.typeText(coverageToken)
        let tokenEntered = expectation(for: NSPredicate { _, _ in
            input.value as? String == self.coverageToken
        }, evaluatedWith: input)
        XCTAssertEqual(XCTWaiter.wait(for: [tokenEntered], timeout: 10), .completed, "必须发送准确场景标记，不能把旧文本与新标记拼接")
        waitForInputKeyboard()
        beginKeyboardDismissal(mode)
        tapWhenReady(app.buttons["切换按住说话"].firstMatch, "场景输入后收键盘")
        tapWhenReady(app.buttons["切换文字输入"].firstMatch, "场景恢复文字模式")
        let send = app.buttons[name == "plain" ? "打断并发送" : "发送"].firstMatch
        tapWhenReady(send, "场景发送")
    }
    private func reveal(_ element: XCUIElement, _ app: XCUIApplication) {
        for _ in 0..<8 {
            if element.exists && element.isHittable { return }
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.65)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.3)))
        }
        ready(element, "消息内工具详情")
    }
    private func post(_ operation: String, _ body: [String: Any]) -> [String: Any] {
        let done = expectation(description: "原生虚拟场景 " + operation)
        var code = 0; var value: [String: Any] = [:]
        var request = URLRequest(url: URL(string: "http://127.0.0.1:9394/coverage/" + operation)!)
        request.httpMethod = "POST"; request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try! JSONSerialization.data(withJSONObject: body); request.timeoutInterval = 3
        URLSession.shared.dataTask(with: request) { data, response, _ in
            code = (response as? HTTPURLResponse)?.statusCode ?? 0
            if let data = data { value = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:] }
            done.fulfill()
        }.resume()
        XCTAssertEqual(XCTWaiter.wait(for: [done], timeout: 4), .completed)
        XCTAssertTrue([200, 204].contains(code), "虚拟场景控制失败：" + operation + " HTTP " + String(code))
        return value
    }

    private func beginKeyboardDismissal(_ mode: String) {
        let done = expectation(description: "记录主动收键盘阶段")
        var accepted = false
        var status = 0
        var failure = ""
        var request = URLRequest(url: URL(string: "http://127.0.0.1:9394/events")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try! JSONSerialization.data(withJSONObject: ["type": "native-keyboard-dismissal", "mode": mode])
        request.timeoutInterval = 3
        let task = URLSession.shared.dataTask(with: request) { _, response, error in
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
            failure = error?.localizedDescription ?? ""
            accepted = status == 204
            done.fulfill()
        }
        task.resume()
        XCTAssertEqual(XCTWaiter.wait(for: [done], timeout: 4), .completed)
        XCTAssertTrue(accepted, "只有键盘持续稳定通过后才能主动结束输入阶段：HTTP " + String(status) + " " + failure)
    }

    private func waitForInputKeyboard() {
        waitForDiagnostic("实际输入与系统键盘稳定") { value in
            guard let key = value["latestKeyboard"] as? [String: Any] else { return false }
            return key["open"] as? Bool == true && key["inputVisible"] as? Bool == true && key["previewStable"] as? Bool == true && key["keyboardSettled"] as? Bool == true
        }
    }

    private func waitForHomePage() {
        waitForDiagnostic("首页路由与编辑页退出完成") { value in
            guard let page = value["page"] as? [String: Any], let launch = value["launch"] as? [String: Any] else { return false }
            return page["path"] as? String == "/home" && page["editor"] as? Bool == false
                && (page["time"] as? Double ?? 0) >= (launch["time"] as? Double ?? .infinity)
        }
    }

    private func waitForDiagnostic(_ name: String, check: @escaping ([String: Any]) -> Bool) {
        let deadline = Date().addingTimeInterval(25)
        let began = ProcessInfo.processInfo.systemUptime
        var attempts = 0
        NSLog("诊断等待开始：%@，uptime=%.3f", name, began)
        while Date() < deadline {
            attempts += 1
            let done = expectation(description: name)
            var valid = false
            var detail = "尚未回调"
            let polledAt = ProcessInfo.processInfo.systemUptime
            var request = URLRequest(url: URL(string: "http://127.0.0.1:9394/status")!)
            request.timeoutInterval = 2
            let task = URLSession.shared.dataTask(with: request) { data, response, error in
                if let data = data, let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { valid = check(value) }
                detail = "HTTP=\((response as? HTTPURLResponse)?.statusCode ?? 0)，bytes=\(data?.count ?? 0)，error=\(error?.localizedDescription ?? "")"
                done.fulfill()
            }
            task.resume()
            let received = XCTWaiter.wait(for: [done], timeout: 3) == .completed
            if !received { task.cancel() }
            let elapsed = ProcessInfo.processInfo.systemUptime - polledAt
            if elapsed > 1 || !received { NSLog("诊断轮询：%@，耗时=%.3f，received=%@，valid=%@，%@", name, elapsed, String(received), String(valid), detail) }
            if received && valid { NSLog("诊断等待通过：%@，耗时=%.3f，次数=%d", name, ProcessInfo.processInfo.systemUptime - began, attempts); return }
            Thread.sleep(forTimeInterval: 0.2)
        }
        NSLog("诊断等待失败：%@，耗时=%.3f，次数=%d", name, ProcessInfo.processInfo.systemUptime - began, attempts)
        XCTFail("原生运行证据未通过：" + name)
    }

    private func tapWhenReady(_ element: XCUIElement, _ name: String) {
        // WebKit 在布局/输入模式转换后异步更新可访问树；逐个等待目标按钮可交互。
        ready(element, name)
        element.tap()
    }

    private func ready(_ element: XCUIElement, _ name: String) {
        let condition = expectation(for: NSPredicate { _, _ in
            guard element.exists && element.isEnabled, let app = self.inspectedApp else { return false }
            let frame = element.frame
            let viewport = app.frame
            // Ionic入场期间AX会先暴露整个位于屏幕外的按钮；此时isHittable不是返回false，
            // 而是抛Activation point invalid。先等待真实几何可见，再保留原生命中检查。
            guard frame.minX.isFinite && frame.minY.isFinite && frame.width.isFinite && frame.height.isFinite,
                  frame.width > 0 && frame.height > 0,
                  viewport.contains(CGPoint(x: frame.midX, y: frame.midY)) else { return false }
            return element.isHittable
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
