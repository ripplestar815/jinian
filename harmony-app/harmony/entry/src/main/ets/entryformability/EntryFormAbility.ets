import { FormExtensionAbility, formBindingData, formInfo, formProvider } from '@kit.FormKit';
import { Want } from '@kit.AbilityKit';
import {
  addWidgetForm,
  anniversaryFormBinding,
  dimensionNameOf,
  findWidgetForm,
  loadAnniversarySnapshot,
  loadWidgetSnapshot,
  pickDefaultAnniversaryItemId,
  removeWidgetForm,
  takePendingAnniversaryPin,
  todayISO,
  updateAnniversaryForm,
  widgetCardData,
  WidgetCardData,
  WidgetFormRecord,
  WidgetSnapshot
} from '../bridge/WidgetData';

const IDENTITY_KEY: string = 'ohos.extra.param.key.form_identity';
const DIMENSION_KEY: string = 'ohos.extra.param.key.form_dimension';
const NAME_KEY: string = 'ohos.extra.param.key.form_name';
const FORM_NAME_ANNIVERSARY: string = 'anniversary';

export default class EntryFormAbility extends FormExtensionAbility {
  onAddForm(want: Want): formBindingData.FormBindingData {
    const params: Record<string, Object> | undefined = want.parameters;
    let formId: string = '';
    let dimension: string = '';
    let kind: string = 'today';
    if (params !== undefined) {
      const rawId: Object | undefined = params[IDENTITY_KEY];
      if (typeof rawId === 'string') {
        formId = rawId as string;
      }
      dimension = dimensionNameOf(params[DIMENSION_KEY]);
      const rawName: Object | undefined = params[NAME_KEY];
      if (typeof rawName === 'string' && (rawName as string) === FORM_NAME_ANNIVERSARY) {
        kind = 'anniversary';
      }
    }

    if (kind === 'anniversary') {
      // 从纪念日详情一键添加时，优先绑定用户刚选的那条；否则优先还没被其他卡片绑定的
      const snapshot = loadAnniversarySnapshot(this.context);
      const pendingId: string = takePendingAnniversaryPin(this.context, snapshot);
      const itemId: string =
        pendingId.length > 0 ? pendingId : pickDefaultAnniversaryItemId(this.context, snapshot);
      const record: WidgetFormRecord = {
        formId: formId,
        dimension: dimension,
        kind: 'anniversary',
        itemId: itemId
      };
      if (formId.length > 0) {
        addWidgetForm(this.context, formId, dimension, 'anniversary', itemId);
      }
      return anniversaryFormBinding(this.context, record);
    }

    if (formId.length > 0) {
      addWidgetForm(this.context, formId, dimension);
    }
    const snapshot: WidgetSnapshot | null = loadWidgetSnapshot(this.context);
    const data: WidgetCardData = widgetCardData(snapshot, todayISO(), dimension);
    return formBindingData.createFormBindingData(data);
  }

  onUpdateForm(formId: string): void {
    const form: WidgetFormRecord | null = findWidgetForm(this.context, formId);
    if (form !== null && form.kind === 'anniversary') {
      void updateAnniversaryForm(this.context, formId);
      return;
    }
    const snapshot: WidgetSnapshot | null = loadWidgetSnapshot(this.context);
    const dimension: string = form === null ? '' : form.dimension;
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
