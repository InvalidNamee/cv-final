import type { DataSchema } from '../schema/data'
import type { Algorithm } from '../schema/pipeline'
import type { ConstraintSpec, Sample, SampleContract, SampleMetadata } from '../schema/sample'

export function compatible(from: DataSchema, to: DataSchema) {
  return from.type === to.type
    && (!to.dtype || from.dtype === to.dtype)
    && (!to.layout || from.layout === to.layout)
    && (!to.shape || (from.shape?.length === to.shape.length
      && to.shape.every((size, index) => typeof size === 'string' || size === from.shape?.[index])))
}

function matchingResources<T extends SampleMetadata>(sample: T, input: SampleContract['inputs'][number]): T['resources'] {
  return sample.resources.filter(resource => (resource.role ?? resource.id) === input.name
    && resource.type === input.schema.type && (!resource.schema || compatible(resource.schema, input.schema)))
}

export function checkSample(
  contract: SampleContract, sample: SampleMetadata,
  validators?: Readonly<Record<string, (sample: SampleMetadata, constraint: ConstraintSpec) => boolean | string>>,
) {
  const errors: string[] = []
  if (new Set(sample.resources.map(resource => resource.id)).size !== sample.resources.length) {
    errors.push('sample/' + sample.id + '：素材资源 ID 重复')
  }
  for (const input of contract.inputs) {
    const count = matchingResources(sample, input).length
    if (count < (input.minCount ?? (input.required ? 1 : 0)) || count > (input.maxCount ?? Infinity)) {
      errors.push('sample/' + sample.id + '/' + input.name + '：素材类型或数量不匹配')
    }
  }
  if (validators) {
    for (const constraint of contract.constraints) {
      const outcome = Object.hasOwn(validators, constraint.type) && validators[constraint.type](sample, constraint)
      if (outcome !== true) {
        const reason = typeof outcome === 'string' ? outcome : '素材约束不满足'
        errors.push('sample/' + sample.id + '/' + constraint.type + '：' + reason)
      }
    }
  }
  return errors
}

export function bindSample(
  algorithm: Algorithm, sample: Sample,
  validators?: Readonly<Record<string, (sample: SampleMetadata, constraint: ConstraintSpec) => boolean | string>>,
) {
  const errors = checkSample(algorithm.sampleContract, sample, validators)
  if (errors.length) throw new Error(errors.join('；'))
  const bindings = new Map<string, Sample['resources'][number]>()
  for (const input of algorithm.sampleContract.inputs) {
    const matches = matchingResources(sample, input)
    const node = algorithm.sampleBindings[input.name]
    if (!node || matches.length === 0) continue
    if (matches.length > 1) throw new Error('sampleBindings/' + input.name + '：请为每个输入节点指定独立的素材角色')
    bindings.set(node, matches[0])
  }
  return bindings
}
