# 灵狐发文助手公开构建仓库

此目录是独立 Git 仓库，对应 `gmono/app-linghu-post-build`，用于运行 GitHub Actions 并交付构建产物。应用源码保存在私有主仓库 `gmono/app-linghu-post`，不复制到本仓库。

## 构建入口

- 推送本仓库 `main`，或手动运行「私有源码检查与 iPhone 构建」。
- 手动运行可指定主仓库的 `main` 或完整提交 SHA，构建记录会保存实际源码提交和产物 SHA-256。
- 首先执行前端测试、lint 和生产构建；通过后在 macOS 上构建 `aarch64-apple-ios` 真机未签名 IPA。
- 在运行页面的 artifacts 下载前端产物和未签名 IPA，保留 7 天。未签名 IPA 需要在本机完成 iPhone 签名，不能直接安装。

## 私有源码访问

Actions Secret `SOURCE_DEPLOY_KEY` 是仅允许读取主仓库的专用部署密钥，不是用户的 GitHub 登录凭据。只接受主仓库 `main` 或完整提交 SHA，不启用外部 PR 触发，不持久化 checkout 凭据。

本仓库不保存源码、证书、描述文件、密码、API key 或成品文件。iPhone 签名材料留在本机；现有 Apple 工程、Xcode 14 工程格式和原有 iOS workflow 不改写。
