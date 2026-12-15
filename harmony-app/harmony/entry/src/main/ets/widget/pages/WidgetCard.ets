interface WidgetItem {
  title: string;
  meta: string;
  color: string;
}

const INK_LIGHT: string = '#2B2927';
const INK_DARK: string = '#F3EDE0';
const PENCIL_LIGHT: string = '#6F695F';
const PENCIL_DARK: string = '#C2B9A8';
const RULE_LIGHT: string = '#D9CFBB';
const RULE_DARK: string = '#443F38';
const HIGH_LIGHT: string = '#FFE07A';
const HIGH_INK: string = '#2B2927';

let storage: LocalStorage = new LocalStorage();

function parseItems(raw: string): WidgetItem[] {
  if (raw.length === 0) {
    return [];
  }
  try {
    const list = JSON.parse(raw) as WidgetItem[];
    if (!Array.isArray(list)) {
      return [];
    }
    const out: WidgetItem[] = [];
    for (const item of list) {
      if (item === null || item === undefined) {
        continue;
      }
      if (
        typeof item.title === 'string' &&
        typeof item.meta === 'string' &&
        typeof item.color === 'string'
      ) {
        out.push({ title: item.title, meta: item.meta, color: item.color });
      }
    }
    return out;
  } catch (error) {
    return [];
  }
}

@Entry(storage)
@Component
struct WidgetCard {
  @LocalStorageProp('dateLabel') dateLabel: string = '今天';
  @LocalStorageProp('dateShort') dateShort: string = '今天';
  @LocalStorageProp('weekday') weekday: string = '';
  @LocalStorageProp('theme') theme: string = 'light';
  @LocalStorageProp('pendingCount') pendingCount: string = '';
  @LocalStorageProp('completedToday') completedToday: string = '';
  @LocalStorageProp('hidden') hidden: string = '0';
  @LocalStorageProp('stale') stale: string = '0';
  @LocalStorageProp('hasSnapshot') hasSnapshot: string = '0';
  @LocalStorageProp('itemsJson') @Watch('syncItems') itemsJson: string = '[]';
  @State itemList: WidgetItem[] = [];
  @LocalStorageProp('footer') footer: string = '';
  @LocalStorageProp('dimension') dimension: string = '2*2';

  aboutToAppear(): void {
    this.syncItems();
  }

  private syncItems(): void {
    this.itemList = parseItems(this.itemsJson);
  }

  private itemKey(item: WidgetItem, index: number): string {
    return `${index}|${item.title}|${item.meta}|${item.color}`;
  }

  private leftItems(): WidgetItem[] {
    const out: WidgetItem[] = [];
    if (this.itemList.length > 0) out.push(this.itemList[0]);
    if (this.itemList.length > 2) out.push(this.itemList[2]);
    return out;
  }

  private rightItems(): WidgetItem[] {
    const out: WidgetItem[] = [];
    if (this.itemList.length > 1) out.push(this.itemList[1]);
    if (this.itemList.length > 3) out.push(this.itemList[3]);
    return out;
  }

  private isDark(): boolean {
    return this.theme === 'dark';
  }

  private ink(): string {
    return this.isDark() ? INK_DARK : INK_LIGHT;
  }

  private pencil(): string {
    return this.isDark() ? PENCIL_DARK : PENCIL_LIGHT;
  }

  private rule(): string {
    return this.isDark() ? RULE_DARK : RULE_LIGHT;
  }

  private paperRes(): Resource {
    if (this.isDark()) {
      return $r('app.media.widget_paper_dark');
    }
    return $r('app.media.widget_paper_light');
  }

  private itemCount(): number {
    return this.itemList.length;
  }

  private pendingNumber(): number {
    const value: number = parseInt(this.pendingCount, 10);
    return Number.isNaN(value) ? 0 : value;
  }

  private completedNumber(): number {
    const value: number = parseInt(this.completedToday, 10);
    return Number.isNaN(value) ? 0 : value;
  }

  private compact(): boolean {
    return this.dimension === '2*2' || this.dimension === '1*2' || this.dimension === '1*1';
  }

  private cardFooter(visible: number): string {
    const pending: number = this.pendingNumber();
    const completed: number = this.completedNumber();
    if (this.hidden === '1' || pending === 0) {
      return '';
    }
    if (pending > visible) {
      return `还有 ${pending - visible} 条`;
    }
    if (completed > 0) {
      return `今日已完成 ${completed} 条`;
    }
    return '';
  }

  private promptTitle(): string {
    if (this.stale === '1' || this.hasSnapshot !== '1') {
      return '今日待办待更新';
    }
    return '今天没有待办';
  }

  private promptSub(): string {
    if (this.stale === '1' || this.hasSnapshot !== '1') {
      return '';
    }
    const completed: number = this.completedNumber();
    if (completed > 0) {
      return `今日已完成 ${completed} 条`;
    }
    return '';
  }

  private openApp(): void {
    postCardAction(this, {
      action: 'router',
      abilityName: 'EntryAbility',
      params: {
        qdOpenToday: '1'
      }
    });
  }

  @Builder
  header(compact: boolean) {
    Row() {
      Text('今日待办')
        .fontSize(compact ? 11 : 15)
        .fontWeight(FontWeight.Bold)
        .fontColor(HIGH_INK)
        .backgroundColor(HIGH_LIGHT)
        .padding({
          left: compact ? 4 : 6,
          right: compact ? 4 : 6,
          top: 2,
          bottom: 2
        })
        .borderRadius(3)
        .maxLines(1)
      Blank()
      Text(compact ? this.dateShort : `${this.dateLabel} ${this.weekday}`)
        .fontSize(compact ? 10 : 11)
        .fontColor(this.pencil())
        .maxLines(1)
    }
    .width('100%')
    .alignItems(VerticalAlign.Center)
  }

  @Builder
  taskRow(item: WidgetItem, dense: boolean) {
    Row() {
      Row()
        .width(dense ? 3 : 4)
        .height(dense ? 22 : 28)
        .borderRadius(2)
        .backgroundColor(item.color)
        .margin({ right: dense ? 8 : 10 })
      Column() {
        Text(item.title)
          .fontSize(dense ? 12 : 15)
          .fontWeight(FontWeight.Medium)
          .fontColor(this.ink())
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
        if (item.meta.length > 0) {
          Text(item.meta)
            .fontSize(dense ? 9 : 11)
            .fontColor(this.pencil())
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .width('100%')
            .margin({ top: 2 })
        }
      }
      .alignItems(HorizontalAlign.Start)
      .layoutWeight(1)
    }
    .width('100%')
    .alignItems(VerticalAlign.Center)
  }

  @Builder
  promptBody(compact: boolean) {
    Column() {
      Text(this.promptTitle())
        .fontSize(compact ? 13 : 16)
        .fontWeight(FontWeight.Medium)
        .fontColor(this.ink())
        .maxLines(1)
      if (this.promptSub().length > 0) {
        Text(this.promptSub())
          .fontSize(compact ? 9 : 11)
          .fontColor(this.pencil())
          .margin({ top: compact ? 4 : 6 })
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
    }
    .width('100%')
    .layoutWeight(1)
    .justifyContent(FlexAlign.Center)
    .alignItems(HorizontalAlign.Center)
  }

  @Builder
  hiddenBody(compact: boolean) {
    if (compact) {
      Column() {
        Stack({ alignContent: Alignment.Center }) {
          Image($r('app.media.widget_oval'))
            .width(70)
            .height(44)
            .objectFit(ImageFit.Contain)
          Text(this.pendingCount)
            .fontSize(22)
            .fontWeight(FontWeight.Bold)
            .fontColor(HIGH_INK)
        }
        Text('件事待办')
          .fontSize(10)
          .fontColor(this.pencil())
          .margin({ top: 1 })
        Text(this.footer.length > 0 ? this.footer : '内容已隐藏')
          .fontSize(9)
          .fontColor(this.pencil())
          .margin({ top: 1 })
          .maxLines(1)
      }
      .width('100%')
      .layoutWeight(1)
      .justifyContent(FlexAlign.Center)
      .alignItems(HorizontalAlign.Center)
    } else {
      Row() {
        Stack({ alignContent: Alignment.Center }) {
          Image($r('app.media.widget_oval'))
            .width(88)
            .height(56)
            .objectFit(ImageFit.Contain)
          Text(this.pendingCount)
            .fontSize(30)
            .fontWeight(FontWeight.Bold)
            .fontColor(HIGH_INK)
        }
        Column() {
          Text('件事待办')
            .fontSize(15)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.ink())
          Text(this.footer.length > 0 ? this.footer : '内容已隐藏')
            .fontSize(11)
            .fontColor(this.pencil())
            .margin({ top: 3 })
        }
        .alignItems(HorizontalAlign.Start)
        .margin({ left: 12 })
        .layoutWeight(1)
      }
      .width('100%')
      .layoutWeight(1)
      .alignItems(VerticalAlign.Center)
    }
  }

  @Builder
  compactCard() {
    Column() {
      this.header(true)
      Divider()
        .strokeWidth(1)
        .color(this.rule())
        .margin({ top: 6, bottom: 6 })
      if (this.stale === '1' || this.hasSnapshot !== '1' || this.pendingCount === '0') {
        this.promptBody(true)
      } else if (this.hidden === '1') {
        this.hiddenBody(true)
      } else {
        Column() {
          Column({ space: 8 }) {
            ForEach(
              this.itemList.slice(0, 2),
              (item: WidgetItem, index: number) => {
                this.taskRow(item, true)
              },
              (item: WidgetItem, index: number) => this.itemKey(item, index)
            )
          }
          .width('100%')
          .alignItems(HorizontalAlign.Start)
          if (this.cardFooter(2).length > 0) {
            Text(this.cardFooter(2))
              .fontSize(9)
              .fontColor(this.pencil())
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .width('100%')
              .margin({ top: 6 })
          }
        }
        .width('100%')
        .layoutWeight(1)
        .justifyContent(FlexAlign.Center)
        .alignItems(HorizontalAlign.Start)
      }
    }
    .width('100%')
    .height('100%')
    .padding({ left: 12, right: 12, top: 13, bottom: 10 })
  }

  @Builder
  wideCard() {
    Column() {
      this.header(false)
      Divider()
        .strokeWidth(1)
        .color(this.rule())
        .margin({ top: 7, bottom: 7 })
      if (this.stale === '1' || this.hasSnapshot !== '1' || this.pendingCount === '0') {
        this.promptBody(false)
      } else if (this.hidden === '1') {
        this.hiddenBody(false)
      } else {
        Column() {
          Column() {
            if (this.itemCount() <= 1) {
              ForEach(
                this.itemList.slice(0, 1),
                (item: WidgetItem, index: number) => {
                  this.taskRow(item, false)
                },
                (item: WidgetItem, index: number) => this.itemKey(item, index)
              )
            } else {
              Row({ space: 16 }) {
                Column({ space: 9 }) {
                  ForEach(
                    this.leftItems(),
                    (item: WidgetItem, index: number) => {
                      this.taskRow(item, true)
                    },
                    (item: WidgetItem, index: number) => this.itemKey(item, index * 2)
                  )
                }
                .layoutWeight(1)
                .alignItems(HorizontalAlign.Start)
                Column({ space: 9 }) {
                  ForEach(
                    this.rightItems(),
                    (item: WidgetItem, index: number) => {
                      this.taskRow(item, true)
                    },
                    (item: WidgetItem, index: number) => this.itemKey(item, index * 2 + 1)
                  )
                }
                .layoutWeight(1)
                .alignItems(HorizontalAlign.Start)
              }
              .width('100%')
              .alignItems(VerticalAlign.Center)
            }
          }
          .width('100%')
          .layoutWeight(1)
          .justifyContent(FlexAlign.Center)
          .alignItems(HorizontalAlign.Start)
          if (this.cardFooter(4).length > 0) {
            Text(this.cardFooter(4))
              .fontSize(10)
              .fontColor(this.pencil())
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .width('100%')
              .margin({ top: 6 })
          }
        }
        .width('100%')
        .layoutWeight(1)
        .alignItems(HorizontalAlign.Start)
      }
    }
    .width('100%')
    .height('100%')
    .padding({ left: 18, right: 18, top: 15, bottom: 12 })
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Image(this.paperRes())
        .width('100%')
        .height('100%')
        .objectFit(ImageFit.Cover)
      if (this.compact()) {
        this.compactCard()
      } else {
        this.wideCard()
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.isDark() ? '#23211F' : '#FBF6EA')
    .onClick(() => {
      this.openApp();
    })
  }
}
