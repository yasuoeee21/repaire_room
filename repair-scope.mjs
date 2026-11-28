const personalElectronics = /笔记本电脑|台式电脑|平板电脑|笔记本|电脑(?!桌|椅)|平板|手机(?!架|壳)|耳机|显示器|游戏机|相机|充电宝|智能手表|打印机/;
const appliances = /洗衣机|电冰箱|冰箱|电视机?|空调|微波炉|电饭煲|电磁炉|热水器|吹风机|电热水壶|电水壶|空气炸锅|扫地机器人|电风扇|台灯|路由器|投影仪|烘干机|音箱/;
const personalOwnership = /自购|自带|个人购买|自费购买|(?:我(?:们)?(?:家|本人|自己)?|自己)(?:刚刚?|新|之前|从家里)?(?:在.{1,8}买|网购|购买|买|带来|带过来|带的)|我(?:自己的|个人的|自用的)/;
const supplied = /(?:房东|公寓|物业|房间|出租屋|入住时)(?:原本|原来|自带|赠送|自己|给我|附带|已经|就)?(?:配|提供|交付|带的|买的|有的)/;
const fault = /开不[了起]|打不开|进水|不能开机|无法|不能用|不能正常|不工作|不起动|启动不了|不启动|不亮|黑屏|不了机|坏|故障|有问题|出问题|有毛病|异常|失灵|漏水|漏液|堵|没电|不通电|没反应|不响应|没声音|充不|不充电|不开机|死机|蓝屏|碎|卡死|不制冷|不制热|不转|连不上|报修|维修|能修|给修|保修|谁修/;
const propertyFixture = /插座|墙插|电路|供电|断路器|空气开关|跳闸|整[户屋间].{0,3}(停电|没电)|停电|水管|水槽|墙面|天花板/;
const devicePower = /开不了|不开机|不通电|无法开机|充不|没电|没反应|黑屏/;

const dangerWord = "冒烟|漏电|火花|焦味|严重漏水|烫伤|起火|着火|明火|发生火灾";
const danger = new RegExp(dangerWord);
const deniedDanger = new RegExp(
  "(?:没有|没闻到|未闻到|没看到|未见|未发现|并非|并未|不是|无|不会|没|未)(?:出现|发现|看到|闻到)?(?:明显|任何)?(?:"
  + dangerWord + ")(?:(?:、|和|或)(?:" + dangerWord + "))*", "g",
);

export function describesDanger(text) {
  return typeof text === "string" && danger.test(text.replace(deniedDanger, ""));
}

export function deviceNameIn(text) {
  if (typeof text !== "string") return null;
  return text.match(personalElectronics)?.[0] ?? text.match(appliances)?.[0] ?? null;
}

function affirmativeOwnership(text) {
  return text.replace(/(?:并不是|不是|并非)(?:我(?:们)?(?:自己)?(?:买|带)|自购|自带|(?:房东|公寓|物业)(?:配备|配|提供))(?:的)?/g, "");
}

export function isProvidedDevice(text) {
  return Boolean(deviceNameIn(text) && supplied.test(affirmativeOwnership(text)));
}

// A lookup requires a reference to an existing repair. Merely requesting a new ticket is common.
export function requestsOrderStatus(text) {
  if (typeof text !== "string") return false;
  return text.split(/[，,。；;！？!?\n]/).some((part) => {
    if (/(?:别|不要|不用|无需|不必|不想|不需要).{0,6}(?:查|看|提|回复|报.{0,2}(?:进度|状态)|说.{0,3}工单)/.test(part)) return false;
    if (/(?:怎么|如何|能否|能不能).{0,4}(?:申请|开|创建|新建|提交|发起).{0,3}工单/.test(part)) return false;
    return /(?:查(?:看|询)?|看(?:看)?|问(?:问)?|调出).{0,8}(?:工单|维修单|报修单|那一?单)|(?:工单|维修单|那一?单|上次.{0,3}报修|报修单).{0,10}(?:进度|进展|状态|记录|详情|情况|查一?下|怎么样|何时|什么时候|有人接|处理了吗)|^(?:工单|报修单|维修单)\s*#?\s*\d+\s*$|(?:师傅|维修人员).{0,4}(?:接单了[吗没]|什么时候[到来])/.test(part.trim());
  });
}

export function personalDeviceReply(text) {
  if (typeof text !== "string" || describesDanger(text) || requestsOrderStatus(text)) return null;
  // Phones or computers used to send evidence are not the subject of the repair.
  text = text.replace(/(?:用|拿|通过|在)(?:我的|自己(?:买)?的)?(?:手机|电脑)(?:上|里|中)?(?:拍|传|查|发|搜|录|看|联系|报修)/g, "");
  const device = deviceNameIn(text);
  if (!device || !fault.test(text)) return null;
  // A working outlet mentioned as evidence should not redirect a device fault to apartment maintenance.
  const possibleFixtureFault = text.replace(/(?:插座|供电|电路)(?:也|都)?(?:是)?(?:没(?:有)?问题|正常|有电|没坏|能正常使用)/g, "");
  if (propertyFixture.test(possibleFixtureFault)) return null;
  if (isProvidedDevice(text)) return null;
  const owned = personalOwnership.test(affirmativeOwnership(text));
  if (!owned && !personalElectronics.test(device)) return null;
  if (!owned) {
    return `这台${device}是您自己购买的，还是入住时公寓配备的？如果是自购设备，可以联系购买商家或品牌售后；如果是公寓配备的，我可以帮您核对设备并继续报修。`;
  }
  const powerNote = devicePower.test(text) ? "如果同一插座上的其他电器也没电，请告诉我插座位置，我可以帮您报修。" : "";
  return `您自购的${device}不在公寓报修范围内，可以凭购买记录联系商家或品牌售后，查询保修和检修方式。${powerNote}`;
}
