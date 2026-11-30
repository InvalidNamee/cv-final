import type { DataSchema } from './data'

export interface FormulaSpec {
  label: string
  latex: string
}

export interface CodeTemplate {
  label: string
  language: string
  source: string
}

export interface RendererDefinition {
  id: string
  name: string
  supportedSchemas: readonly DataSchema[]
  component: string
}

export interface RendererConfig {
  rendererId: string
  source: 'actual' | 'teaching-preview' | 'illustration'
  label?: string
  unit?: string
  note?: string
  options?: Readonly<Record<string, unknown>>
  bindings?: Readonly<Record<string, string>>
}

export interface ExplainerConfig {
  explainerId: string
  bindings: {
    inputs?: Readonly<Record<string, string>>
    outputs?: Readonly<Record<string, string>>
    parameters?: Readonly<Record<string, string>>
    trace?: string
  }
  options?: Readonly<Record<string, unknown>>
}

export interface OperationPresentation {
  description?: string
  formulas?: readonly FormulaSpec[]
  codeTemplates?: readonly CodeTemplate[]
  explainers?: readonly ExplainerConfig[]
}

export interface ControlConfig {
  controlId: string
  options?: Readonly<Record<string, unknown>>
}

export interface AlgorithmPresentation extends OperationPresentation {
  runLabel?: string
  parameterHeading?: string
  parameterHint?: string
  flowLabel?: string
  comparisonLabel?: string
  teachingPreviewLabel?: string
}
