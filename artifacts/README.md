# artifacts/

各条工作线（W07 课件、crawler、web-evolution、design……）的**测试截图、QA 结果与内联调试脚本**。

## 约定

- 这里的东西是生成物，**不入库**：`.gitignore` 拦截 `artifacts/**` 下的全部新文件，只放行本说明。
- 历史遗留：本约定确立前已有 65 个文件被跟踪（`w07/qa-integration`、`w07/qa-venv`、`crawler-web-bp` 的 qa 产物）。它们保持原样，由各自的工单决定是否 `git rm --cached` 移出版本库。
- 交付截图、基线截图不在这里：智域守望的回归基线在 `tests/game/screenshots/baseline/`（入库），交付截图在 `tests/game/screenshots/delivered/`（不入库）。
- 需要给人看的证据：本地重采，或单独发文件；不要为了"留证据"把 PNG 提交进 Git——仓库曾因此涨到 199MB。
