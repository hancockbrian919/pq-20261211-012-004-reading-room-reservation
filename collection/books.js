const leaf = (title, paragraphs, tone) => ({title, paragraphs, tone});
const volumes = {
  docks: {
    name: '港城公共阅览室作业簿',
    accession: 'TC-018',
    versions: {
      1: {
        date: '合成早期记事',
        leaves: [
          leaf('筹建记录', ['借出的旧桌子先放在门厅。', '首日书架只开放两排，值班人员开始抄登记簿。'], 1),
          leaf('开放日程', ['后来每周增加一次晚间阅览。', '学生讨论使用靠窗桌，结束后归还材料。'], 2),
          leaf('抄录附记', ['设备按自愿捐助登记，未收到的条目留空。'], 3),
        ],
      },
      2: {
        date: '合成勘误版',
        leaves: [
          leaf('筹建记录整理', ['旧桌从门厅移至一楼服务台。', '首日登记由值班员核对后补写。'], 1),
          leaf('开放日程补录', ['晚间阅览改为月末最后一周。', '原有讨论桌仍放在窗边。'], 2),
          leaf('勘误表', ['开放日程，旧稿每周一次，核为月末一周。'], 3),
        ],
      },
    },
  },
  campus: {
    name: '港城校园生活通信',
    accession: 'CB-033',
    versions: {
      1: {
        date: '合成初印本',
        leaves: [
          leaf('复印通信', ['教学新楼的走廊挂着读者投稿。', '投稿编号依送稿顺序登记。'], 4),
          leaf('图书互助', ['同学在午后交流各自读过的材料。', '志愿者留下可供讨论的小纸条。'], 5),
          leaf('原件查阅', ['讨论记录由保管席当面提供。', '原件状态需由入口值班员另行确认。'], 6),
        ],
      },
    },
  },
  alumni: {
    name: '校友研究卷首及附记',
    accession: 'AL-027',
    versions: {
      1: {
        date: '合成初印本',
        leaves: [
          leaf('卷首', ['研究手稿叠放于木桌上，书签注明重读日期。', '在整理旧稿时保留未完成的推论。'], 7),
          leaf('附记', ['访谈和主题图册另卷存放。', '班组阅读时先查卷号，再归还临时索引。'], 8),
        ],
      },
    },
  },
};

export function lookup(book, version) {
  if (typeof book !== 'string' || !Object.hasOwn(volumes, book)) return null;
  const volume = volumes[book];
  if (!Object.hasOwn(volume.versions, version)) return null;
  return {...volume.versions[version], id: book, name: volume.name, accession: volume.accession, version};
}

export function locator(book, version, page) {
  const volume = lookup(book, version);
  const entry = volume?.leaves[page - 1];
  if (!entry) return null;
  return {book, version, page, name: volume.name, accession: volume.accession, ...entry};
}

export function inventory() {
  return Object.entries(volumes).map(([id, value]) => ({
    id, name: value.name, accession: value.accession,
    versions: Object.entries(value.versions).map(([version, data]) => ({
      version: Number(version), date: data.date, size: data.leaves.length,
    })),
  }));
}
