import { FormExtensionAbility, formBindingData, formInfo, formProvider } from '@kit.FormKit';
import { Want } from '@kit.AbilityKit';
import {
  addWidgetForm,
  dimensionNameOf,
  dimensionOfForm,
  loadWidgetSnapshot,
  removeWidgetForm,
  todayISO,
  widgetCardData,
  WidgetCardData,
  WidgetSnapshot
} from '../bridge/WidgetData';

const IDENTITY_KEY: string = 'ohos.extra.param.key.form_identity';
const DIMENSION_KEY: string = 'ohos.extra.param.key.form_dimension';

export default class EntryFormAbility extends FormExtensionAbility {
  onAddForm(want: Want): formBindingData.FormBindingData {
    const params: Record<string, Object> | undefined = want.parameters;
    let formId: string = '';
    let dimension: string = '';
    if (params !== undefined) {
      const rawId: Object | undefined = params[IDENTITY_KEY];
      if (typeof rawId === 'string') {
        formId = rawId as string;
      }
      dimension = dimensionNameOf(params[DIMENSION_KEY]);
    }
    if (formId.length > 0) {
      addWidgetForm(this.context, formId, dimension);
    }
    const snapshot: WidgetSnapshot | null = loadWidgetSnapshot(this.context);
    const data: WidgetCardData = widgetCardData(snapshot, todayISO(), dimension);
    return formBindingData.createFormBindingData(data);
  }

  onUpdateForm(formId: string): void {
    const snapshot: WidgetSnapshot | null = loadWidgetSnapshot(this.context);
    const dimension: string = dimensionOfForm(this.context, formId);
    const data: WidgetCardData = widgetCardData(snapshot, todayISO(), dimension);
    formProvider
      .updateForm(formId, formBindingData.createFormBindingData(data))
      .catch(() => {});
  }

  onRemoveForm(formId: string): void {
    removeWidgetForm(this.context, formId);
  }

  onAcquireFormState(want: Want): formInfo.FormState {
    return formInfo.FormState.READY;
  }
}
