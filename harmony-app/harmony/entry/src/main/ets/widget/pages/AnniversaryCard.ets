const AC_WHITE: string = '#FFFDF6';
const AC_SOFT: string = '#E8DFCF';
const AC_SCRIM: string = '#661A1714';
const AC_DARK_BG: string = '#2B2927';

let anniversaryStorage: LocalStorage = new LocalStorage();

/** 预置封面 id → 包内图片资源；未知编号回退到第一张 */
function anniversaryPresetRes(id: string): Resource {
  switch (id) {
    case 'cover-02':
      return $r('app.media.anniv_cover_02');
    case 'cover-03':
      return $r('app.media.anniv_cover_03');
    case 'cover-04':
      return $r('app.media.anniv_cover_04');
    case 'cover-05':
      return $r('app.media.anniv_cover_05');
    case 'cover-06':
      return $r('app.media.anniv_cover_06');
    case 'cover-07':
      return $r('app.media.anniv_cover_07');
    case 'cover-08':
      return $r('app.media.anniv_cover_08');
    case 'cover-09':
      return $r('app.media.anniv_cover_09');
    case 'cover-10':
      return $r('app.media.anniv_cover_10');
    case 'cover-11':
      return $r('app.media.anniv_cover_11');
    case 'cover-12':
      return $r('app.media.anniv_cover_12');
    default:
      return $r('app.media.anniv_cover_01');
  }
}

@Entry(anniversaryStorage)
@Component
struct AnniversaryCard {
  @LocalStorageProp('title') title: string = '纪念日';
  @LocalStorageProp('daysText') daysText: string = '';
  @LocalStorageProp('unitText') unitText: string = '';
  @LocalStorageProp('statusText') statusText: string = '';
  @LocalStorageProp('dateText') dateText: string = '';
  @LocalStorageProp('hasItem') hasItem: string = '0';
  @LocalStorageProp('coverKind') coverKind: string = 'preset';
  @LocalStorageProp('coverId') coverId: string = 'cover-01';
  @LocalStorageProp('imgSrc') imgSrc: string = '';
  @LocalStorageProp('itemId') itemId: string = '';
  @LocalStorageProp('footer') footer: string = '';

  private photoSrc(): string {
    return this.coverKind === 'photo' && this.imgSrc.length > 0 ? this.imgSrc : '';
  }

  private promptText(): string {
    return this.footer.length > 0 ? this.footer : '打开记念同步纪念日';
  }

  private openApp(): void {
    postCardAction(this, {
      action: 'router',
      abilityName: 'EntryAbility',
      params: {
        qdOpenAnniversary: this.itemId
      }
    });
  }

  @Builder
  coverLayer() {
    Stack() {
      Image(anniversaryPresetRes(this.coverId))
        .width('100%')
        .height('100%')
        .objectFit(ImageFit.Cover)
      if (this.photoSrc().length > 0) {
        Image(this.photoSrc())
          .width('100%')
          .height('100%')
          .objectFit(ImageFit.Cover)
      }
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor(AC_SCRIM)
    }
    .width('100%')
    .height('100%')
  }

  @Builder
  cardBody() {
    Column() {
      if (this.hasItem === '1') {
        Row() {
          if (this.daysText.length > 0) {
            Text(this.daysText)
              .fontSize(32)
              .fontWeight(FontWeight.Bold)
              .fontColor(AC_WHITE)
              .maxLines(1)
          }
          Text(this.unitText === '今天' ? '就是今天' : this.unitText)
            .fontSize(this.daysText.length > 0 ? 13 : 22)
            .fontWeight(this.daysText.length > 0 ? FontWeight.Normal : FontWeight.Bold)
            .fontColor(this.daysText.length > 0 ? AC_SOFT : AC_WHITE)
            .margin({ left: this.daysText.length > 0 ? 4 : 0, bottom: this.daysText.length > 0 ? 5 : 0 })
            .maxLines(1)
        }
        .alignItems(VerticalAlign.Bottom)

        Text(this.title)
          .fontSize(14)
          .fontWeight(FontWeight.Medium)
          .fontColor(AC_WHITE)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
          .margin({ top: 2 })
        Text(this.statusText)
          .fontSize(11)
          .fontColor(AC_SOFT)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
          .margin({ top: 1 })
      } else {
        Text(this.promptText())
          .fontSize(13)
          .fontColor(AC_WHITE)
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
      }
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.End)
    .alignItems(HorizontalAlign.Start)
    .padding({ left: 14, right: 14, top: 12, bottom: 13 })
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.coverLayer()
      this.cardBody()
    }
    .width('100%')
    .height('100%')
    .backgroundColor(AC_DARK_BG)
    .onClick(() => {
      this.openApp();
    })
  }
}
