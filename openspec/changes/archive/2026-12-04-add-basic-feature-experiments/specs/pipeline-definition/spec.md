# Spec Delta

## MODIFIED Requirements

### Requirement: 注册并复用流程定义
项目 SHALL 能查询已注册算法及其所属的 sidebar（页面级分类）、二级小类和输入契约、操作引用。

#### Scenario: 接入复用已有算子的算法
- **WHEN** 开发者注册一份引用已有算子和展示能力的流程定义
- **THEN** 同一工作区可加载、运行和展示该流程，开发者只需添加定义与注册项即可接入

#### Scenario: 查询 sidebar 与二级小类
- **WHEN** 开发者查询一个已注册算法或 sidebar
- **THEN** 可看到算法所属的 sidebar、二级小类、输入契约和操作引用，以及该 sidebar 下全部分组与算法叶子
