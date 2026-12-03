import XCTest

// 只采集真实系统键盘的控制组，不把CSS候选或入口操作称为产品验收。
final class KeyboardLayoutProbe: XCTestCase {
    func testCompareFixedRootContainingBlock() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication(bundleIdentifier: "com.linghu.post")
        for probe in ["baseline", "fixed-root"] {
            app.terminate()
            app.launchEnvironment["DYLD_INSERT_LIBRARIES"] = "@executable_path/keyboard-layout-probe.dylib"
            app.launchEnvironment["LINGHU_KEYBOARD_CASE"] = probe
            app.launch()
            let create = app.buttons["新建HTML项目"].firstMatch
            XCTAssertTrue(create.waitForExistence(timeout: 35))
            // 为独立原生观察器等待页面初始化；不是改变产品键盘或布局。
            Thread.sleep(forTimeInterval: 5)
            capture(app, probe + "-首页")
            create.tap()
            let expand = app.buttons["展开对话"].firstMatch
            XCTAssertTrue(expand.waitForExistence(timeout: 30))
            expand.tap()
            let input = app.textViews.firstMatch
            XCTAssertTrue(input.waitForExistence(timeout: 15))
            capture(app, probe + "-聚焦前")
            input.tap()
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
            input.typeText("keyboard probe")
            Thread.sleep(forTimeInterval: 5)
            capture(app, probe + "-真实键盘")
            app.terminate()
        }
    }

    private func capture(_ app: XCUIApplication, _ name: String) {
        let tree = XCTAttachment(string: app.debugDescription)
        tree.name = name + "-原生层级"
        tree.lifetime = .keepAlways
        add(tree)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }
}
