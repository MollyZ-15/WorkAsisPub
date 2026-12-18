# 旅行地图：两个用户指定数据源核查

核查日期：2026-09-11。目标保持不变：全球旅行地图中，将去过的城市**整片真实区域填紫**，允许简化真实多边形，不以点标记或人工分区替代。

仅核查指定官网及其链接的源码仓库、`lutangar/cities.json`；未扩展供应商调研。官网使用 webfetch，GitHub 使用 gh API。核查快照：地图仓库 `05ef4d72013437bbafa1485e32f46ed6ad32ebef`；城市仓库 `a6cd7a8c5424112b1e455cbaf63c41398d3984e7`。

## 结论

**两者可组成世界底图与城市索引，但不能单独或合并提供真实城市整片填色。** 缺少的是：与所选城市可靠对应的真实 `Polygon/MultiPolygon`，以及城市记录到边界记录的匹配关系。简化国家边界不会产生城市边界，城市坐标也不能还原城市范围。

## 1. GeoJSON Maps

- **粒度是国家级（Admin-0，包含数据中的地区实体），不是省州或城市。** 官网标题为 “Download GeoJSON countries”；构建脚本下载 `ne_*_admin_0_countries.zip`。`Regions` 的 Asia、Europe 等是按 `continent` 分组批量选择国家，下载结果仍是国家 Feature 集合，不是省级行政区。[官网](https://geojson-maps.kyd.au/) · [构建脚本](https://github.com/AshKyd/geojson-regions/blob/05ef4d72013437bbafa1485e32f46ed6ad32ebef/go.sh) · [分组逻辑](https://github.com/AshKyd/geojson-regions/blob/05ef4d72013437bbafa1485e32f46ed6ad32ebef/parseCountries.js) · [下载逻辑](https://github.com/AshKyd/geojson-regions/blob/05ef4d72013437bbafa1485e32f46ed6ad32ebef/public/app.js)
- **分辨率不是行政层级，也不是米级定位精度。** `110m / 50m / 10m` 是 Natural Earth 的 1:110,000,000 / 1:50,000,000 / 1:10,000,000 比例尺档位；10m 更详细、文件更大，110m 更概括。官网写成 “110/50/10 metre” 有误，不能据此声称具有 10 米边界精度；三档构建输入均为 Admin-0。[页面源码](https://github.com/AshKyd/geojson-regions/blob/05ef4d72013437bbafa1485e32f46ed6ad32ebef/public/index.html) · [构建脚本](https://github.com/AshKyd/geojson-regions/blob/05ef4d72013437bbafa1485e32f46ed6ad32ebef/go.sh)
- **确实有真实地理面的概括版本。** 实读小文件 `110m/LUX.geojson`：`type=Feature`、`geometry.type=Polygon`、`featurecla=Admin-0 country`、`iso_a2=LU`、`iso_a3=LUX`，另有 `name_zh=卢森堡`。这是卢森堡国家范围，不是卢森堡市范围；国家中文名不能补充城市中文索引。[实际样本](https://github.com/AshKyd/geojson-regions/blob/05ef4d72013437bbafa1485e32f46ed6ad32ebef/public/countries/110m/LUX.geojson)
- **来源与许可：** 官网及 README 声明数据来自 Natural Earth、属公有领域，无需署名；仓库软件 LICENSE 为 Unlicense。官网说明默认采用实际控制边界，不应直接当作所有地区认可的行政口径。仅提高分辨率不会解决边界口径或城市覆盖问题。[官网](https://geojson-maps.kyd.au/) · [README](https://github.com/AshKyd/geojson-regions/blob/05ef4d72013437bbafa1485e32f46ed6ad32ebef/README.md) · [LICENSE](https://github.com/AshKyd/geojson-regions/blob/05ef4d72013437bbafa1485e32f46ed6ad32ebef/LICENSE)

## 2. cities.json

- **覆盖定义不是“全球每一座城市”。** README 引用 GeoNames 的筛选：人口大于 1,000，或为至 PPLA3 层级的行政驻地；写作约 130,000 条。仓库测试注释另记载截至 2026-05 约 169,000 条。这两个都是文档约数，不能冒充本次快照的精确条数；本次未下载全量计数，也未验证逐国完整率。[README](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/README.md) · [测试注释](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/test.js)
- **实际字段只有六个：** `name`、`lat`、`lng`、`country`、`admin1`、`admin2`；坐标和代码是字符串。通过 gh Contents API 请求原始数据前段（Range 请求，读取前三个完整对象即关闭流），而非下载整个约 17 MB 文件。首条如下；另两条为 El Tarter、Sant Julià de Lòria，也均为 `country=AD`、`admin2=""`。[数据](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/cities.json) · [字段转换源码](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/convert.js)

```json
{"name":"Vila","lat":"42.53176","lng":"1.56654","country":"AD","admin1":"03","admin2":""}
```

- **没有面，也没有完整别名体系。** 转换源码仅保留上述六列，丢弃上游 `geonameid`、`asciiname`、`alternatenames`、人口、地物分类等；输出没有 `geometry` 或边界坐标序列。不能因 GeoNames 上游拥有别名，就假定本仓库包含中文名、拼音、旧称或稳定城市 ID。[转换源码](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/convert.js)
- **中文与重名消歧需补充。** 单个 UTF-8 `name` 不等于完整中文检索支持；应结合国家、行政区及坐标确认候选，不能只用名称当唯一键。`admin1/admin2` 的含义随国家变化，不能统一解释为省/市，也不能默认等同于中国行政区划代码或将国外 admin2 一律视为城市。README 提供 `country.admin1`、`country.admin1.admin2` 到行政区英文名的关联方式，但样本已有空 admin2，且这两份附表也是名称索引，不含行政面。[README](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/README.md) · [转换源码](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/convert.js)
- **来源与许可：** 下载脚本明确取 GeoNames `cities1000.zip` 及两份行政代码表；README 声称按月更新，本次 HEAD 提交日期为 2026-08-01，不能据此保证实时性。仓库数据为 CC BY 4.0，使用时应保留适当署名、来源与许可链接，并标明修改；不能把底图的公有领域许可套到城市数据上。[下载脚本](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/download.js) · [README](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/README.md) · [LICENSE](https://github.com/lutangar/cities.json/blob/a6cd7a8c5424112b1e455cbaf63c41398d3984e7/LICENSE)

## 组合方式与缺口

1. 地图数据可做简化世界底图；cities.json 可做城市候选索引、定位与部分行政消歧。城市国家代码为 alpha-2；地图文件通常按 alpha-3 命名，可利用面属性 `iso_a2` 建立关联，但必须处理缺失/特殊代码，不能直接拼接文件名。源码对异常 alpha-3 也有回退处理。
2. 要满足已批准需求，还需补齐目标城市的真实边界面、城市与边界的可靠匹配、中文/别名映射及缺失覆盖处理。城市应对应哪个行政或城市范围也要明确，不能仅凭 admin1/admin2 自动认定。完成匹配后可简化真实边界再填紫；这两个来源本身缺少该面数据层。
3. 若另行考虑按城市点生成 Voronoi 并裁剪至国界，那是**人工最近点分区，不是真实城市边界，也不是对真实边界的简化**；结果还依赖收录哪些点。它改变原需求，必须取得用户新的明确选择，本次不建议静默替换。

建议：保留两者作为“世界底图 + 城市索引”候选，不将其评估为已经解决“全球城市整片真实区域填紫”。本次仅研究记录，不修改应用、不提交代码。
