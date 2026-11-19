# 本地图像处理接口

`POST /api/process` 接收 `multipart/form-data`：

| 字段 | 内容 |
| --- | --- |
| `image` | 一个 JPEG 或 PNG 文件，可传视频截图 PNG。按内容识别，不依赖文件名或声明的 MIME 类型。 |
| `algorithm` | `gaussian`、`contrast`、`convolution`、`harris` 或 `canny`。 |
| `params` | JSON 对象字符串；用 `{}` 采用默认值。字段、范围与默认值见 [算法说明](ALGORITHMS.md)。 |

图像文件最大 10 MiB，解码后宽、高各不超过 4096 像素。每次请求只接收一个图像，输入仅在内存处理，不保存或上传到其他服务。

```sh
curl -fsS http://127.0.0.1:8000/api/process \
  -F 'image=@sample.png' \
  -F 'algorithm=gaussian' \
  -F 'params={"kernelSize":7}'
```

HTTP 200 返回 JSON：`imageBase64` 为不含 data URL 前缀的 PNG Base64，`algorithm` 为实际方法，`params` 为实际生效值，`backend` 固定为 `"cpu"`。卷积回显的 `params.matrix` 是实际使用的 3×3 核，只用于结果展示，不作为请求参数。前端通过已有的 Vite 代理向相对路径 `/api/process` 发请求；发送 `FormData` 时让浏览器自动设置带边界的 Content-Type。

失败响应是 `{"detail":"原因"}`：400 表示坏图像、缺失字段或参数不合法，413 表示尺寸或体积超限，415 表示不是 multipart 请求，500 表示处理失败。现有 `GET /api/health` 不变。
