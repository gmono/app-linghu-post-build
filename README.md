# 灵狐发文助手公开构建仓库

此目录是独立 Git 仓库，对应 `gmono/app-linghu-post-build`，用于运行 GitHub Actions 并交付构建产物。应用源码保存在私有主仓库 `gmono/app-linghu-post`，不复制到本仓库。

## 构建入口

- 推送本仓库 `main`，或手动运行「私有源码检查与 iPhone 构建」。
- 手动运行可指定主仓库的 `main` 或完整提交 SHA，构建记录会保存实际源码提交和产物 SHA-256。
- 首先执行前端测试、lint 和生产构建；通过后在 macOS 上构建 `aarch64-apple-ios` 真机未签名 IPA。
- 在运行页面的 artifacts 下载前端产物和未签名 IPA，保留 7 天。未签名 IPA 需要在本机完成 iPhone 签名，不能直接安装。
- 独立的 `iphone-launch.yml` 在原生 iPhone 模拟器对照中文/ASCII 内部路径，并用复用的 XCTest 宿主操作三类项目、手机两模式和返回，保存截图和系统崩溃日志。这不是真机远程验收，不修改私有仓库中的冻结 Apple 工程。
- 独立的 `iphone-compile-diagnostics.yml` 只接受完整源码 SHA，固定 Xcode 16.4 与 x86_64 模拟器目标，使用两次 `-v` 完成单次详细编译，不启动模拟器或运行交互矩阵。失败时仍保留经过凭据替换的编译输出、解压后的 Xcode 活动日志与源码校验清单；不上传应用包、私有源码和签名材料，不修改既有构建入口。

## 私有源码访问

Actions Secret `SOURCE_DEPLOY_KEY` 是仅允许读取主仓库的专用部署密钥，不是用户的 GitHub 登录凭据。只接受主仓库 `main` 或完整提交 SHA，不启用外部 PR 触发，不持久化 checkout 凭据。

本仓库不保存源码、证书、描述文件、密码、API key 或成品文件。iPhone 签名材料留在本机；现有 Apple 工程、Xcode 14 工程格式和原有 iOS workflow 不改写。

## 本地 out 目录规范

- `artifacts/` 是唯一正式交付目录，每个平台、架构只保留一个当前正式版本，不能同时保留多个“最终版”。当前分组为 `ios/` 的 iPhone arm64 IPA 和 `android/` 的 Android arm64 APK。
- 新包先完成构建、签名及同名 JSON 的源码提交、字节数、SHA-256 校验，成功后才删除同组旧包及 JSON、idsig 等附属文件；失败时保留原来的可用版本。不清理其他架构、证书或有效构建缓存。
- 私有主仓库 `scripts/ios-package/sign-iphone.mjs` 自动执行单版本归档；Android 校验归档后，在主仓库执行 `node scripts/artifacts/retain-current.mjs <当前正式APK绝对路径>`。
- `downloads/` 仅保留当前正式包所需的 CI 输入；`tmp/` 是临时工作文件，都不能作为正式交付路径。新包发布时同步更新主仓库 currentprogress.md 和交付清单，清除过期的“当前版本”说明。
- 以上本地目录均已忽略，不提交到本公开仓库；公开内容仍只有构建定义、检查工具和说明。

独立 iPhone 原生检查位于 `ios-smoke/`，由 `iphone-launch.yml` 在 GitHub iPhone 模拟器运行 XCTest。当前新增检查真实 Rust Agent IPC/ACL、系统键盘避让、背景预览稳定、浮窗实际拖动和底栏节点/贴底；通信只连 runner 本机虚拟 Responses，不使用真实模型或用户密钥。诊断观察器及官方 Channel 副本仅加入独立诊断包，正式 IPA 不包含它们。测试代码已加入不等于运行通过，结果见运行日志与私有源码 currentprogress.md。

当前手机交互检查覆盖：右上角聊天按钮展开/收起、面板内最大化对话、整体拖动悬浮预览并贴边、最大化返回。独立诊断任务时限120分钟，保留完整编译及原生结果；超时取消不能算检查通过。冻结的iPhone plist只声明竖屏，不把无法旋转的截图称为iPhone横屏验收。

系统键盘检查须连续稳定1200ms，随后输入、页面、导航或预览不稳定时撤销该模式的通过记录；不能将首次瞬间正常永久记作通过。同时记录html/body/root的实际框体、CSS高度、文档滚动与visualViewport偏移，根clientHeight不代表CSS使用高度。状态轮询可容忍单次网络超时，产品几何判定保持严格。

独立Manager三平台验证使用`workspace-manager.yml`，需传私有源码完整SHA；分别在Linux、Windows、macOS编译、运行Rust测试并上传独立程序、工具链与SHA-256清单。此流程不修改既有iOS流程、不接收签名材料；编译成功不等同物理手机或Podman虚拟机运行验收。

Manager流程还通过真实程序运行认证、64KiB二进制资源往返、改名/删除、路径拒绝和进程重启持久化；报告独立归档。它不执行Podman，不代表容器运行验证。

独立原生诊断使用官方XcodeGen 2.46.0预编译包，固定大小与SHA-256，单独准备后才开始XCTest计时；不再通过Homebrew更新临时编译最新工具。正式iPhone构建和签名入口保持原样。

启动诊断允许显式指定独立夹具完整提交SHA，以复用已归档的同源码程序验证检查工具修复。产品源码、模拟器包与夹具版本分别记录，不能把夹具版本当作新产品源码。最终72场景汇总及原始状态保存为JSON，原有请求计数和零错误断言保持不变。

独立容器验收使用手动`workspace-podman.yml`，输入私有源码完整SHA，在GitHub原生Windows和macOS下载固定官方Podman5.2.5并核对字节数与SHA-256。真实程序按需建立专用Machine／connection，再验证Ubuntu22.04、Shell输出、取消、持久化及删除；结束仅停止本实例VM。报告记录backend、Machine身份、来源SHA及宿主能力。此流程不使用本地Windows Docker，不修改既有iOS流程，不上传配置令牌、源码或VM磁盘；Runner不具备虚拟化能力时保留失败证据，不能将编译通过当容器通过。

独立FFmpeg核心重建使用手动`ffmpeg-core.yml`，只消费`ffmpeg-build/source-lock.json`中的公开上游归档，不取得私有应用源码。完整配方保留x264／x265等原有能力，生成实际源码包、补丁及哈希，执行真实WASM编码和独立音画解码；详细边界见`ffmpeg-build/README.md`。候选附件不是正式核心替换、长期源码分发或手机验收。

独立FFmpeg长期分发入口为`ffmpeg-release.yml`，输入已成功的核心构建ID与完整配方SHA；先核对官方附件、WASM产物身份和完整实际源码树，再把核心与对应源码一起发布到固定Release。公开Git仍不提交二进制或私有应用源码。实现和未覆盖的产品组合边界见`ffmpeg-build/README.md`；只有实际发布并下载回读后才计渠道完成。
