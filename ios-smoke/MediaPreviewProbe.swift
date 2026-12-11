import XCTest

// 独立原生Tauri模拟器专项。系统按钮可信tap驱动真实媒体解码，不能替代物理手机或原生controls验收。
final class MediaPreviewProbe: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "com.linghu.post")
    private var state: [String: Any] = [:]

    func testPersistedAudioAndVideoPreview() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        app.launchEnvironment["DYLD_INSERT_LIBRARIES"] = "@executable_path/input-event-probe.dylib"
        app.launch()
        defer { capture("媒体检查结束") }
        openLibrary()
        waitFor("产品导入两种真实媒体") { value in
            value["phase"] as? String == "资源就绪" && value["imported"] as? Bool == true
                && (value["resources"] as? [[String: Any]])?.count == 2
        }
        let initialRun = state["runId"] as? String
        let originalUris = (state["resources"] as? [[String: Any]] ?? []).compactMap { $0["uri"] as? String }.sorted()
        capture("经产品导入并落库")
        // 同一应用真实重启，重新从IDataStore读取；不在诊断脚本中直接访问IndexedDB。
        app.terminate(); app.launch()
        openLibrary(previousRun: initialRun)
        waitFor("冷启动读取同一资源GUID") { value in
            value["runId"] as? String != initialRun && value["phase"] as? String == "资源就绪"
                && value["imported"] as? Bool == false
                && (value["resources"] as? [[String: Any]] ?? []).compactMap { $0["uri"] as? String }.sorted() == originalUris
        }
        for (kind, name) in [("audio", "原生媒体专项音频.wav"), ("video", "原生媒体专项视频.mp4")] {
            tap(app.buttons["查看资源 " + name].firstMatch, "打开产品资源详情")
            waitFor(kind + "真实Blob元数据") { value in
                let entry = (value["cases"] as? [String: [String: Any]])?[kind]
                return entry?["metadata"] as? Bool == true && entry?["controls"] as? Bool == true
                    && (kind != "video" || entry?["preload"] as? String == "auto" && entry?["playsInline"] as? Bool == true)
            }
            tap(app.buttons["诊断播放"].firstMatch, "可信原生点击播放")
            waitFor(kind + "实际播放进度") { value in
                let entry = (value["cases"] as? [String: [String: Any]])?[kind]
                return entry?["paused"] as? Bool == false && entry?["trusted"] as? Bool == true
                    // 上次真实失败发生在10.697秒暂停；明确覆盖换色后的区间，不能只暂停片头。
                    && (entry?["currentTime"] as? Double ?? 0) > (kind == "video" ? 10.25 : 0.2)
                    && (kind != "video" || entry?["red"] as? Bool == true && entry?["blue"] as? Bool == true)
            }
            tap(app.buttons["诊断暂停"].firstMatch, "可信原生点击暂停")
            waitFor(kind + "暂停后时钟稳定") { value in
                ((value["cases"] as? [String: [String: Any]])?[kind])?["pausedStable"] as? Bool == true
            }
            tap(app.buttons["诊断继续"].firstMatch, "可信原生点击恢复")
            waitFor(kind + "恢复播放与真实解码") { value in
                ((value["cases"] as? [String: [String: Any]])?[kind])?["completed"] as? Bool == true
            }
            capture(kind + "播放暂停恢复通过")
            tap(app.buttons["关闭预览"].firstMatch, "关闭产品预览")
        }
        XCTAssertEqual((state["csp"] as? [Any])?.count, 0, "存在CSP违规，不能将播放报告为通过")
        XCTAssertEqual((state["errors"] as? [Any])?.count, 0)
        let data = try JSONSerialization.data(withJSONObject: state, options: .prettyPrinted)
        let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        attachment.name = "原生媒体完整报告"; attachment.lifetime = .keepAlways; add(attachment)
    }

    private func openLibrary(previousRun: String? = nil) {
        // 首次IndexedDB初始化的禁用状态独立记录；就绪后仍执行相同原生范围／命中断言。
        waitFor("首页项目初始化完成", timeout: 120) { value in
            let startup = value["startup"] as? [String: Any]
            let button = startup?["button"] as? [String: Any]
            return value["runId"] as? String != previousRun && button?["ready"] as? Bool == true
        }
        tap(app.buttons["新建HTML项目"].firstMatch, "新建HTML项目")
        tap(app.buttons["打开资源库"].firstMatch, "产品顶部资源库入口")
    }

    private func tap(_ element: XCUIElement, _ label: String) {
        let ready = expectation(for: NSPredicate { _, _ in
            guard element.exists && element.isEnabled else { return false }
            let frame = element.frame
            guard frame.width > 0 && frame.height > 0 && self.app.frame.contains(CGPoint(x: frame.midX, y: frame.midY)) else { return false }
            return element.isHittable
        }, evaluatedWith: element)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 35), .completed, label + "未就绪")
        element.tap()
    }

    private func waitFor(_ name: String, timeout: TimeInterval = 40, check: @escaping ([String: Any]) -> Bool) {
        let until = Date().addingTimeInterval(timeout)
        while Date() < until {
            let done = expectation(description: name)
            var received: [String: Any]?
            var request = URLRequest(url: URL(string: "http://127.0.0.1:9396/status")!)
            request.timeoutInterval = 2
            let task = URLSession.shared.dataTask(with: request) { data, _, _ in
                if let data = data, let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    received = value["latest"] as? [String: Any]
                }
                done.fulfill()
            }
            task.resume()
            if XCTWaiter.wait(for: [done], timeout: 3) != .completed { task.cancel() }
            if let value = received {
                state = value
                if !(value["errors"] as? [Any] ?? []).isEmpty { XCTFail("原生媒体错误：\(value)"); return }
                if check(value) { return }
            }
            Thread.sleep(forTimeInterval: 0.15)
        }
        XCTFail("原生媒体证据未通过：" + name + "；最近状态：\(state)")
    }

    private func capture(_ name: String) {
        let tree = XCTAttachment(string: app.debugDescription)
        tree.name = name + "-原生层级"; tree.lifetime = .keepAlways; add(tree)
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name; screenshot.lifetime = .keepAlways; add(screenshot)
    }
}
