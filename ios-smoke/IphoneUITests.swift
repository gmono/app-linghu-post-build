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
        app.launch()
        for label in ["新建HTML项目", "新建模板项目", "新建直接绘图"] {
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
            let chat = app.buttons["切换为对话主界面"].firstMatch
            ready(chat, "切换为对话主界面")
            chat.tap()
            let maximize = app.buttons["最大化预览"].firstMatch
            ready(maximize, "悬浮预览最大化")
            capture(app, "对话与悬浮预览-" + label)
            maximize.tap()
            let voice = app.buttons["切换按住说话"].firstMatch
            ready(voice, "语音入口")
            voice.tap()
            ready(app.buttons["按住说话"].firstMatch, "按住说话按钮")
            // 只验证入口，不启动尚未接入的 iOS 原生 ASR。
            app.buttons["切换文字输入"].firstMatch.tap()
            ready(back, "返回首页")
            back.tap()
            ready(app.buttons["新建HTML项目"].firstMatch, "返回后的创建入口")
            XCTAssertEqual(app.state, .runningForeground)
        }
        capture(app, "完成三类项目往返")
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
