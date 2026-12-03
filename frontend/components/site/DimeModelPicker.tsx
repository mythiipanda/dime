export interface PickerModel {
  id: string;
  engine: string;
  label: string;
  default?: boolean;
  available?: boolean;
  custom?: boolean;
  probeError?: string;
}
