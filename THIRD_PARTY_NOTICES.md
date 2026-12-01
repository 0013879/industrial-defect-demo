# 第三方依赖与样例来源

## 应用代码

本项目新写界面、SQLite 任务管理、结果统计和导出代码。没有复制参考 ZIP 中的 HTML、模型、文档或图片。此处不据此判定最终法律权属；正式归属按学校文件及开发事实确认。

## 运行依赖

FastAPI、Uvicorn、python-multipart、Pillow、tzdata、NumPy、OpenCV Headless、ONNX Runtime 等通过 pip 安装，许可证文本保留在对应已安装包的 dist-info 目录。交付或再分发时应核验并保留各依赖所需的声明，不把第三方库作为自主源码申报。

## 标注样例

`assets/samples/` 中六张钢材图片复制自用户项目 `datasets/NEU_DET_YOLO/images/test`；框坐标由对应 `labels/test` 中 YOLO 人工标注转换。来源、文件哈希、原始对应类别和框存于 manifest.json。

NEU 表面缺陷数据库官方页面：https://faculty.neu.edu.cn/songkechen/zh_CN/zdylm/263270/list/index.htm

内置图及标注用于本地学习演示；本轮没有确认数据再分发或商业使用许可。公开发布及提交可分发运行包前，应核查数据使用条款；也可替换为取得授权或自行拍摄并标注的图片。

## 已接入模型

旧实验源权重：`experiments/neu50_baseline_seed42_20261015_cpu_restart/weights/best.pt`。
其原运行环境依赖 `repos/shankswhite-YOLO-KAN`，仓库附 GNU AGPL v3 许可证。

本交付包含由该权重导出的 `models/neu_det_yolo11n.onnx`，没有复制整个原仓库或原训练数据。原仓库附带的 AGPL-3.0 许可证保留在 `models/UPSTREAM_LICENSE.txt`，模型来源、原权重哈希和导出哈希见 `MODEL_SOURCE.json`。

默认模型已升级为原100轮云端实验baseline权重导出的 `models/neu_det_yolo11n_100.onnx`，其来源和哈希另存 `MODEL_SOURCE_100.json`。旧50轮模型保留以便追溯，不改写历史任务。升级并不改变对上游代码及数据权利的说明。

模型架构和原训练依赖来自第三方，不声明为用户原创算法。使用ONNX运行并不自动消除上游许可义务；公开分发、部署和申报前，仍应结合具体代码、模型与数据条款确认授权范围及学校要求。对新写应用功能与第三方依赖边界如实说明。

## Three.js

The workshop uses Three.js 0.180.0, distributed under the MIT license.
The unmodified WebGL modules and license are bundled in static/vendor/three.
Upstream: https://github.com/mrdoob/three.js/tree/r180
