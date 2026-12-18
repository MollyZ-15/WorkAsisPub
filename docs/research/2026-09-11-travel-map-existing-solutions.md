# 全球旅行足迹地图：现成方案与低成本城市轮廓

调研日期：2026-09-11。仅调研，不实现应用、不注册服务、不调用带密钥的商业 API、不提交。证据来自官方网页与通过 `gh` 读取的项目源码；接口能力是文档核实，不等于已实测全球覆盖率。

## 结论

**可以低成本实现，不必先找到全球统一、完整的市级行政区数据库。** 世界底图只显示陆地、国家等背景；仅在用户搜索或新增到访城市时获取该城市的 Polygon/MultiPolygon，确认后保存并覆盖为紫色。平移、缩放、再次打开地图不应重新查询所有城市。

- **最便宜且省事的接入建议：LocationIQ Free + Leaflet + 简单世界底图。** 官方免费额为 5,000 请求/日，Search 已明确支持 `polygon_geojson` 与拓扑保持简化；个人使用通常不需要付费。[1][2]
- **希望直接选择便宜付费托管：Maps.co，$15/月、100,000 请求/月。** 官方明确支持先 Search 得到 OSM 对象，再 Lookup 请求多边形；不是把普通瓦片套餐误当市界服务。[4][5]
- **完全不想接 API：** 已知城市可从 Who's On First 挑选现成 GeoJSON 保存；本次实际读取了巴黎 locality 的 Polygon。少量手动补齐可行，但自己维护全球地名搜索比接托管 API 麻烦。[10]
- **现成旅游应用可以借鉴，但不能夸大为精确满足需求：** Scratch Map 是国家/部分国家行政区涂色；Dawarich 是轨迹、到访建议与确认；本次未核实到开箱即用、全球任意城市整片填紫且支持后续 AI 确认的完整应用。[8][9]

上述建议接受部分城市无边界、轮廓简化及用户选择近似范围。geoBoundaries/gbOpen 某国缺某级边界，不应继续作为整个产品的阻塞条件；本次不依赖其全球 ADM 到“城市”的统一映射，也未重新审计其覆盖表。

## 服务商核实

价格为访问日官方美元标价，不含税、汇率及其他服务成本。免费额度、月付与年付不可混用。

| 服务 | 当前可核实价格/额度 | 实际多边形能力 | 保存、署名及判断 |
| --- | --- | --- | --- |
| LocationIQ | Free $0：5,000 请求/日，2 请求/秒，60 请求/分；Developer 月付 $100：25,000 请求/日；Developer 年付 $990/年 | Search `polygon_geojson=1` 输出几何，`polygon_threshold` 以度指定简化容差并保持拓扑；不是 bbox | 定价 FAQ 明确说响应数据可永久保存，但免费“请求-响应对缓存”只允许 48 小时；不要把两者混为无限期通用查询缓存。免费商用需显著链接 `Search by LocationIQ.com`。另遵守源数据署名。[1][2][3] |
| Maps.co 托管 Nominatim | Free Demo：25,000 请求以 5 请求/秒运行，之后限 1 请求/秒；不能据此宣称每月重置 25,000。月付 $15/100,000 请求，5 请求/秒，无每日限额；下一档 $40/300,000 | **明确记载在 `/lookup`**：`osm_ids` + `polygon_geojson=1`，也支持 KML/SVG/WKT。Search 参数表没有列 polygon，因此推荐两步，不假定参数透传 | 条款允许使用、导出、发布地理编码结果，须符合适用数据许可；未写明缓存 TTL/永久存储期限。OSM/ODbL 仍适用；长期多边形持久化细节待确认，不声称“无条件永久缓存”。[4][5][6] |
| OSMF 公共 Nominatim | 免费；全应用合计最高 1 请求/秒，不是每天保证额度或 SLA | Search `polygon_geojson=1` 返回对象完整几何；`polygon_threshold` 支持简化 | 必须阅读并遵守使用政策：标识应用的 Referer/User-Agent、署名、缓存、可切换服务。禁止自动补全、系统枚举全球城市、网格反查；批量另有限制。不作为默认商业后端。[7] |
| Geoapify | **未核实当前价格、免费额度及多边形 credits 倍率**；定价与文档官网多次超时，不引用记忆中的数字 | 官方 OpenAPI 已确认 Boundaries `geometry_1000/5000/10000` 返回按米精度简化的 Polygon/MultiPolygon；默认是 `point`。Place Details 的 `features=details` 返回对象记录及几何 | 官方 schema 的 OSM 示例含 ODbL 与署名字段；服务自身缓存/持久化条件、套餐是否包含所需几何权限未核实。能力成立，但不能据此宣布价格最低。[12] |

**LocationIQ 套餐陷阱：** $45/月 Maps Lite 的定价页一处列 Geocoding，另一处又写“Access to only Map APIs”，信息有歧义。不要为了城市轮廓贸然购买；免费接口能力已明确，付费选择按无歧义的 Developer 或询价处理。[1]

**LocationIQ 保存边界：** 用“已确认城市的几何快照”作为用户旅行记录，符合 FAQ 对响应数据永久保存的直观表述；把相同查询长期缓存成服务则受另一条约束。正式上线前可确认两者具体边界。完整 ToS 嵌入 Google 文档，本次其正文抓取超时，因此本报告不是完整合同审查。[1][3]

**公共 Nominatim 特别提示：** [官方使用政策](https://operations.osmfoundation.org/policies/nominatim/) 还明确约束 LLM 推荐与平台集成。只应由开发者有意识地选择并承担合规责任；不把公共服务包装成通用低代码/AI 搜索服务。小规模用户主动提交搜索可以考虑，自动补全不可以；小型一次性批量需单线程、单机器、缓存，超过一天或周期执行仅 4 请求/分。不能按 1 请求/秒换算成可放心吃满的日配额。[7]

## 最小可用流程

这里是研究建议，不是本次已经写入应用的实现。

1. 加载简单世界背景，保存一份已确认城市列表。背景可用 Natural Earth 公共领域国家/陆地数据，不必买街道瓦片，也不必显示未到访城市边界。[11]
2. 用户主动搜索“城市 + 省/州 + 国家”，展示少量候选；带国家过滤，避免同名城市。不要默认第一名正确，也不要仅靠中文地名做唯一键。
3. 对候选请求或读取多边形，展示名称、国家、层级和轮廓供用户确认。仅 `Polygon/MultiPolygon` 进入填色层；Point、LineString、bbox 不能冒充市界。
4. 保存选定对象 ID、来源、几何快照、来源时间、署名、范围语义与到访状态。按当前记录渲染，不随每次开图重新搜索。
5. 找不到合适面仍允许记到访：保留点标记并显示“边界待补”；也可选 WOF 轮廓或用户确认的手绘近似面。使用更大的县/都市区必须明示，不悄悄替代。缺一座城市不妨碍其他城市涂色。
6. 后续 AI 只提取候选城市与到访证据，进入待确认队列；人确认后才加入紫色层。地图服务不是到访事实验证器，AI 不编造坐标轮廓，也不覆盖人工否决。[9]

### 已核实的接口模式

以下是参数示意，不包含密钥，也未发起商业 API 请求。

```text
LocationIQ Search:
/search?q=Paris,France&countrycodes=fr&format=json
  &addressdetails=1&polygon_geojson=1&polygon_threshold=0.001

Maps.co:
/search?city=Paris&countrycodes=fr&format=json
/lookup?osm_ids=R<selected-relation-id>&polygon_geojson=1&format=json
```

LocationIQ 返回 JSON 列表中的 `geojson` 几何可包装成 Feature。`polygon_threshold=0.001` 只是容差起点，不是等距 100 米保证，单位是角度且经度距离随纬度变化。OSM 对象应保留类型与 ID；`N/W/R` 不能互换，city node 的 Lookup 不会凭空变出行政 relation。[2][5][7]

Geoapify 的 `part-of` 是“包含这个地点的边界”，`consists-of` 是“其内部子边界”，不等于“直接返回输入城市自身”。如果选中了城市对象，先考察 Place Details 的几何；如果手中只有中心点，再用 `part-of` 找容纳它的行政候选，不能把所有包含层级统统涂紫。[12]

渲染无需专门旅游 SDK。Leaflet 官方 GeoJSON 示例已有 `style(feature)`、`filter(feature)`、`onEachFeature`；对已确认的 Polygon/MultiPolygon 设置 `fillColor: '#8b5cf6'`、`fillOpacity: 0.5` 即是需要的填色机制。当前 main 示例使用 `new GeoJSON(...)`，应匹配实际选定版本，不能把 main 示例 API 当作所有已发布版本相同。[13]

### “整座城市”到底是哪一种面

- **行政城市/municipality：** 有法定边界，但可能含大量农村，国家间层级不一致。不是统一 ADM2/ADM3 就能解决。
- **城市建成区/urban footprint：** 比较接近肉眼看到的城区，但可能跨多个行政城市，也可能被切成几块。
- **县、州、都市区：** 可能和城市同名，不能因为名称吻合就自动采用。
- LocationIQ 文档甚至把 town、village、district、borough 等归入标准化 `city` 字段；该字段存在不证明结果就是所需城市行政面。[2]
- WOF 巴黎实例是 `locality`、`src:geom=frgov`，真实 Polygon 面积约 105 平方公里；文件也有其他来源属性，判定当前几何来源应看 `src:geom`，不能随便拿 `qs:type=urban core` 当最终几何语义。[10]
- 世界视角下，小城市的真实面积可能只占几像素。建议低缩放辅以紫色点，放大后显示整块紫色面，而不是人为扩大行政面来保证醒目。这是显示策略，不是数据缺陷。

## 现成项目与数据

以下 5 个仓库均通过 `gh` 验证存在，并实际读取相关代码或数据。许可证描述不替代资产源许可，也不是“公开仓库可以随意复制”。

| 仓库 | 实际核实内容 | 许可与适合借鉴之处 |
| --- | --- | --- |
| [ad3m3r5/scratch-map](https://github.com/ad3m3r5/scratch-map) | `views/map.pug` 加载 SVG；`public/js/scratch.js` 点击实体、确认年份/相册、POST `/scratch`；`renderScratched` 按 ID 加 `.scratched` | AGPL-3.0；最接近手动整块涂色现成应用，但地图主要是国家、州省等，并无全球城市搜索轮廓库。SVG 原素材另见 `docs/MAPS.md`，复用须查各素材许可。[8] |
| [Freika/dawarich](https://github.com/Freika/dawarich) | README 支持轨迹导入、城市统计、Areas、Visits；`app/models/visit.rb` 明确 `suggested: 0, confirmed: 1, declined: 2`，有 `confidence` 和保护人工记录的逻辑 | AGPL-3.0；可参考“机器建议、人确认/拒绝”的状态模型，不能说它已用 AI 实现全球城市行政区填色。完整自托管栈比单一足迹组件重。[9] |
| [whosonfirst-data/whosonfirst-data-admin-fr](https://github.com/whosonfirst-data/whosonfirst-data-admin-fr) | 实读 `data/101/751/119/101751119.geojson`：Paris、locality、Polygon、稳定 WOF ID、Wikidata Q90、来源与层级 | 混合源许可；原创部分 CC0，源数据可含 CC-BY 等，需链接 LICENSE 并遵守来源署名。适合为精选城市保存现成面，不保证每条 locality 都有适用面。[10] |
| [geoapify/geoapify-openapi-specs](https://github.com/geoapify/geoapify-openapi-specs) | 实读 Boundaries、Place Details、Geometry schemas，确认点/简化面区别以及空间包含关系接口 | 仓库 MIT 只许可规范代码，不代表 API 数据免费或可以无限保存；是可复用接口规范，不是旅行应用。[12] |
| [Leaflet/Leaflet](https://github.com/Leaflet/Leaflet) | 实读 `docs/examples/geojson/index.md`，支持 Polygon/MultiPolygon、逐 feature 样式、过滤、点击 popup | BSD-2-Clause；最小渲染模块，不自带城市边界，也不要求所有底图要素都已预载。[13] |

另查到 `benjamintd/scratch-map`，但 GitHub license 字段为空，本次不把它计入已明确许可的推荐复用列表。

**其他现成数据：Natural Earth Urban Areas。** 官方直接提供建成区面，页面列 12.49 MB、版本 4.0.0，基于 2002-2003 年 MODIS、1 km 数据。官方说明还需和 populated places 做关联以获得名称，可作为粗略城区备选，但数据较旧，不是“按城市名精确查行政边界”的直接替代。Natural Earth 数据为 public domain。[11]

## 行业产品对照

- [been / REBR AS](https://www.been.app/)：官方支持点击国家涂色、州省县等区域、离线内置世界地图。国家功能免费，区域属于一次性 Premium；官网未列具体金额，本次不编造。说明“世界背景 + 部分层级着色”是实用产品路径，但不证明全球城市全覆盖。[14]
- [Polarsteps](https://www.polarsteps.com/)：官方展示行程规划、自动轨迹、步骤更新、到访国家统计及隐私控制。适合参考旅行记录体验；没有核实到任意城市整面填紫功能或可嵌入的市界 API，不能把营销地图当可购买多边形数据源。[15]

两者都是成品应用参照，不是本应用自动获得其数据或代码使用权的渠道。

## 个人使用量与费用

假设只在提交搜索或确认新地点时请求，不按输入每个字符请求，不追踪实时 GPS：

| 使用场景 | 粗略 API 请求数 | 解释 |
| --- | --- | --- |
| 首次整理 100 座城市 | 100-300 次 | 一次搜索可同时拿面，或搜索 + lookup，再留候选重试余量 |
| 较多历史：500 座城市 | 500-1,500 次 | 可分批处理；公共 Nominatim 不能因此被当作保证可用的批处理服务 |
| 日常每月新增 10 座 | 10-30 次/月 | 地名消歧和轮廓请求 |
| 每天打开地图 10 次 | 已保存城市的边界 API 为 0 | 前提是按许可持久化几何并直接读取；底图瓦片费用另算 |

这是架构估算，不是供应商账单承诺。LocationIQ 定价 FAQ 说一次成功 API 调用通常计一个 request credit；Geoapify credits 权重未核实，不能直接用上述请求数当 credits。[1]

**建议预算：** 首选 LocationIQ Free，边界查询费 $0；静态 Natural Earth 背景没有瓦片 API 调用，仍有普通网站托管/流量成本。如果更愿意直接付费，Maps.co 的 $15/月已远超上述个人需求，不需要 $100/月档，也无需自托管全球 Nominatim。两者基于 OSM 的结果可能共享同样的缺口，换供应商不一定补齐缺失城市。

## 未决项与验证边界

- 没有供应商账号/密钥，因此没有声称已拿到免费档真实生产响应，也没有测量中国、东南亚、非洲等目标城市成功率或延迟。
- Geoapify 的官网 pricing、boundaries、apidocs 多次超时；通过其 GitHub 官方 OpenAPI 补证功能，但价格、免费 credits、几何调用倍率、存储条款仍未知。
- LocationIQ 完整 ToS 正文未取到；FAQ 的永久保存与请求缓存区别已明确披露。Maps.co 免费 Demo 是否按月恢复及持久化具体期限也未明确，不推断。
- 对自己常去的少量城市，未来抽查候选层级、实际面、是否明显过大及免费档访问即可；发现少数缺口则手动补齐/标待补。**不把全球完整覆盖测试作为开始使用的门槛。**
- AI 推理费、底图瓦片/地图浏览费、托管流量、税费、维护成本与 API 边界查询费分开；本次没有核实这些金额。
- 若面向公众发布，应另核实目标地区地图展示与数据合规要求；本报告仅讨论技术与已查到的许可，不提供法律结论。

## 一手来源

1. LocationIQ 定价、计费、缓存 FAQ：https://locationiq.com/pricing
2. LocationIQ Search 参数：https://docs.locationiq.com/reference/search
3. LocationIQ 署名：https://locationiq.com/attribution ；ToS 入口：https://locationiq.com/tos
4. Maps.co 价格：https://geocode.maps.co/plans/
5. Maps.co 含 Lookup 多边形参数：https://geocode.maps.co/docs/endpoints/ ；数据来源：https://geocode.maps.co/docs/
6. Maps.co 使用、导出及发布条款：https://geocode.maps.co/terms/
7. Nominatim 几何与搜索：https://nominatim.org/release-docs/latest/api/Search/ ；公共服务政策：https://operations.osmfoundation.org/policies/nominatim/
8. Scratch Map 源码：https://github.com/ad3m3r5/scratch-map/blob/main/public/js/scratch.js ；地图说明：https://github.com/ad3m3r5/scratch-map/blob/main/docs/MAPS.md ；许可：https://github.com/ad3m3r5/scratch-map/blob/main/LICENSE
9. Dawarich 状态模型：https://github.com/Freika/dawarich/blob/master/app/models/visit.rb ；功能与自托管说明：https://github.com/Freika/dawarich ；许可由 GitHub repository API 核实为 AGPL-3.0。
10. WOF 巴黎实数据：https://github.com/whosonfirst-data/whosonfirst-data-admin-fr/blob/master/data/101/751/119/101751119.geojson ；许可：https://github.com/whosonfirst-data/whosonfirst-data-admin-fr/blob/master/LICENSE.md
11. Natural Earth 许可：https://www.naturalearthdata.com/about/terms-of-use/ ；Urban Areas：https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-urban-area/
12. Geoapify 官方 Boundaries schema：https://github.com/geoapify/geoapify-openapi-specs/blob/main/api-specs/boundaries/boundaries-api-openapi-specs.json ；Place Details：https://github.com/geoapify/geoapify-openapi-specs/blob/main/api-specs/place-details/place-details-api-openapi-specs.json ；未成功获取的定价入口：https://www.geoapify.com/pricing/
13. Leaflet 官方 GeoJSON 示例源码：https://github.com/Leaflet/Leaflet/blob/main/docs/examples/geojson/index.md ；仓库许可由 GitHub repository API 核实为 BSD-2-Clause。
14. been 官方功能与 Premium 说明：https://www.been.app/
15. Polarsteps 官方功能：https://www.polarsteps.com/
