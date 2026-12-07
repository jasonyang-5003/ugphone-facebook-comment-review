# UgPhone 社媒评论收集

用于活动评论收集、截图审核和奖励 UID 整理的 Windows 工具，支持 Facebook、X 和 Discord。Discord 使用独立页面。

## 下载与安装

在 [Releases](https://github.com/jasonyang-5003/ugphone-facebook-comment-review/releases/latest) 下载最新版 Windows x64 安装包，运行后选择安装目录。

安装包未进行代码签名，Windows 可能提示未知发布者。请核对下载仓库和发布页提供的 SHA-256。升级前请先复制需要保留的 UID 名单。

## Facebook 和 X

1. 打开软件中的连接 Apify，按照页面教程填写自己的 Apify API Token。
2. 粘贴 Facebook 或 X 活动帖链接，按需填写抓取条数并开始收集。
3. 在审核列表查看内容、回复和截图，修正 UID，将不符合规则的条目标记为不通过。
4. 按美国、德国、香港、新加坡或待确认服务器筛选，再复制通过审核的 UID，每个 UID 单独一行。服务器可从评论和同组回复自动识别，也可以手动修改。

在全部服务器视图复制时，名单包含待确认服务器的合格 UID。

Facebook 使用 Apify 评论采集服务，支持整理同一用户的相关评论和楼中楼回复。X 使用 kaitoeasyapi/twitter-reply，按会话读取回复。采集覆盖率受平台和第三方服务影响，页面会提示任务状态和数量异常。付费任务开始前请确认自己的 Apify 额度。

## Discord

### 连接 Bot

在左侧打开 Discord 页面，点击连接 Discord Bot。

1. 按第一步的邀请按钮，将 Bot 加入要收集内容的服务器。邀请操作需要相应的服务器管理权限。
2. 在第二步输入管理员私下提供的 Bot Token，验证并连接。

本工具使用的 Bot Application ID 为 1577971747557212190。[邀请 Bot](https://discord.com/oauth2/authorize?client_id=1577971747557212190&scope=bot&permissions=66560)

Bot 需要目标频道的查看频道、读取消息历史权限，以及 Message Content Intent。遇到特权意图申请提醒时，需要 Bot 所有者在 Discord Developer Portal 完成申请并获得批准。频道权限覆盖也会影响读取结果。

### 收集和审核

1. 粘贴文字频道、论坛频道或论坛帖子链接。
2. 输入开始时间和截止时间，统一按北京时间解释，截止时间包含所选分钟。
3. 收集频道消息、可访问的公开帖子和楼内回复，以及消息中的图片附件。
4. 检查自动识别的文字 UID 和兑换码服务器，点击右侧 × 将条目标记为不通过。也可以手动修改 UID、服务器并恢复条目。
5. 按美国、德国、香港、新加坡筛选，点击复制 UID 即可得到每行一个 UID 的名单。

UID 位数可变，保留前导零。图片用于人工审核，UID 从文字提取。连续数字也可能属于其他内容，请人工核对。服务器支持常见别名，例如 US、America、América。无法确定的条目进入待确认服务器，可单独筛选并复制。

同一 UID 多次出现时，以时间最新的一条为准，旧条目自动排除。将最新条目标为不通过后，旧条目仍排除。全部服务器视图可直接复制已识别服务器的合格 UID。待确认服务器中的 UID 通过对应筛选单独复制。

审核界面展示内容和图片，不展示发帖人。图片缓存上限为 256 MB，较早的图片可能被清理，下载失败会显示提示。私有归档帖子、已删除消息和 Bot 无权访问的内容可能无法收集。

## 费用和账号

- 软件本身没有内置收费或订阅。
- Facebook、X 使用 Apify 账号额度，费用依采集服务和当时的定价计算。当前 X 单次任务设置 0.50 美元费用上限，可能因此提前结束。
- Discord 通过官方 Bot API 读取，当前流程无需额外购买采集服务，受 Discord 权限和限流约束。
- 请按平台规则、服务器授权范围使用。持有 Bot Token 的人可操作该 Bot，管理员应谨慎分发，泄露后立即重置。

## 数据保存

桌面版将 Apify 和 Discord Token 分开保存在本机应用数据目录，使用 Electron safeStorage 调用 Windows 加密能力。Token 留在主进程，界面通过受限接口执行操作。断开连接会删除对应的本机凭证。

网页版将 Token 和审核草稿放在当前标签页的 sessionStorage。桌面版审核草稿同样使用会话存储，建议完成审核后及时复制 UID。工具没有运营方集中保存评论的业务服务器。采集时会向 Apify、Discord 及相应图片地址发送必要请求。Discord 图片只在本机服务或软件进程内存缓存中保留，重启后需要重新收集。

## 本地运行

需要 Node.js 22 或更高版本和 npm。Windows 桌面开发、打包需能下载 Electron 和构建工具。

```powershell
npm ci
npm start
```

打开 http://localhost:4173 。如端口被占用，可在 PowerShell 先设置 $env:UGPHONE_PORT = '4174'。

```powershell
npm run desktop
npm run dist:win
```

安装包输出到 dist/，文件名格式为 UgPhone-Comment-Review-Setup-版本号-x64.exe。网页服务仅绑定本机回环地址。

## 验证范围

演示数据可用于检查审核、筛选和复制。自动化检查覆盖模拟 Discord 消息、时间边界和桌面接口。真实采集结果取决于所使用账号、Bot 权限、特权意图审批和第三方服务状态。
