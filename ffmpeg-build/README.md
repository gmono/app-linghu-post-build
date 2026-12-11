# 锁定源码重建FFmpeg核心

此目录只保存公开第三方依赖的锁文件及独立构建／验收工具，不读取私有应用源码、模型凭据或签名材料。手动工作流为`.github/workflows/ffmpeg-core.yml`，只在GitHub原生Linux Runner执行，不启动本地Windows Docker，不修改Apple工程或原iOS流程。

`source-lock.json`固定20份上游归档的下载地址、字节数及SHA-256；SDL2另核对Emscripten官方端口的SHA-512。底层Emscripten3.1.40镜像固定OCI digest。采用core发布提交`71aa99d37c02a7b4c435275ca9ef50e612f6efa1`的完整Dockerfile，不使用同名wrapper旧标签，不删减GPL编码器。

`prepare.py`在独立空目录准备实际源码，拒绝哈希错误、路径越界及逃逸链接；zimg恢复其真实googletest子模块。生成的`upstream-build.patch`将16个远程Git来源换成本地锁定源码，并限定make并发。Emscripten源码及SDL2从锁定归档恢复，重建系统库，不沿用镜像中未知的预编译端口。系统构建工具包版本另记录，不声称整个环境逐字节可重复。

Emscripten编译工具本身另按其原有package-lock.json执行`npm ci --omit=dev --ignore-scripts`，不能删除SDK目录后只恢复Git源码而漏掉优化器的acorn等依赖。`npm-install.py`关闭npm内部重试，仅对明确网络错误每5秒重试；鉴权、完整性、锁文件错误及进程终止直接退出。禁止用巨大fetch-retries模拟无限重试，避免npm预分配重试数组耗尽内存。实际Node／npm版本和工具依赖树另存于build-evidence。这些通用构建工具依赖不作为应用运行时包安装。

Linux独立复验方式（目录必须由使用者显式指定，不能在系统盘无意新建缓存）：

```bash
PYTHONDONTWRITEBYTECODE=1 python3 prepare.py --work /外置盘/独立构建目录 --cache /外置盘/源码归档缓存
bash build.sh /外置盘/独立构建目录
node check-core.mjs /外置盘/独立构建目录/binary/dist/esm /外置盘/独立构建目录/delivery/check
python3 finish.py /外置盘/独立构建目录
```

本机构建前需先按项目构建卷UUID核对外置盘；上述脚本不自动选择或创建磁盘。仅`build.sh`调用Linux Docker，未获得本地容器使用范围时只使用GitHub工作流。

验收实际加载WASM并检查完整编码器、字体／缩放滤镜、错误后reset、H.264＋AAC转码及独立解码的六帧颜色、音频能量和MP3／FLAC往返。Node运行的构建检查不能替代Tauri正式Worker或物理手机验收。

Runner须先安装并实际调用宿主`ffmpeg`与`ffprobe`，再开始长时间核心编译；它们只用于独立生成夹具和解码核对，不替代被测WASM。该工具不保证预装于GitHub Ubuntu镜像。2026-12-11第六轮已编译完成，但因宿主命令缺失而在Node检查前退出；这不是WASM检查通过或WASM失败的证据。后续工作流提前准备依赖，并在验收失败时也保留原始ESM候选核心以供诊断；只有通过检查后形成的`delivery/manifest.json`才是候选交付清单。

CI附件含实际构建源码树、完整版权／许可证、上游补丁、构建脚本和来源／产物哈希。七天附件只用于候选制品审核；它不是长期对应源码分发安排。旧npm核心的构建对应关系、产品组合许可边界、长期渠道、Tauri接入与物理手机验证没有因为本目录存在而自动完成。新核心通过这些相应检查前不替换应用锁文件或正式安装包。

## 长期核心与对应源码发布

独立手动入口`.github/workflows/ffmpeg-release.yml`只接受已经成功的核心构建运行ID和完整配方提交SHA。`collect_candidate.py`核对实际工作流、来源仓库、事件、提交与官方附件摘要，拒绝链接、越界及重复归档路径；明确网络错误每5秒重试，业务错误退出。`verify_delivery.py`流式核对27,000余源码条目、来源清单、实际补丁与Git中的全部配方，同时核对核心文件和真实WASM报告身份。

所有校验通过后，流程先创建草稿、上传核心与完整对应源码包及核验清单，完成后再公开固定Release；不覆盖已经存在的同名Release或附件。Git只保存工具和说明，二进制与完整上游源码通过Release附件交付，不复制私有应用源码、凭据或签名。Release渠道不同于七天有效的Actions附件；具体发布完成情况必须以实际Release及下载回读记录为准。

该渠道只解决独立第三方核心及其对应源码的取得方式，不替代产品组合许可判断、应用接入或物理手机验收。
