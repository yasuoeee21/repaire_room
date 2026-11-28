import assert from "node:assert/strict";
import test from "node:test";
import { describesDanger, deviceNameIn, isProvidedDevice, personalDeviceReply, requestsOrderStatus } from "./repair-scope.mjs";

test("自购设备说明售后渠道，归属不明先澄清，公寓配备的交回报修流程", () => {
  for (const message of ["我买的电脑开不了机", "是我买的电脑开不了机", "我自带的显示器黑屏了", "自己带来的空调不制冷"]) {
    const reply = personalDeviceReply(message);
    assert.match(reply, /不在公寓报修范围内/);
    assert.match(reply, /商家或品牌售后/);
    assert.doesNotMatch(reply, /工单|已派单|紧急/);
  }
  assert.match(personalDeviceReply("我的电脑开不了机"), /还是入住时公寓配备/);
  assert.match(personalDeviceReply("这台电脑不是我买的，不能开机"), /还是入住时公寓配备/);
  for (const message of ["房东配的电脑开不了机", "公寓提供的电脑坏了", "空调不制冷", "我用手机拍了空调故障的照片", "我买的电脑桌坏了", "我刚买了一台电脑"]) {
    assert.equal(personalDeviceReply(message), null, message);
  }
  assert.equal(deviceNameIn("我的笔记本电脑开不了机"), "笔记本电脑");
  assert.equal(isProvidedDevice("电脑是公寓配备的，不是我买的"), true);
  assert.equal(isProvidedDevice("不是公寓配备的，这台电脑是我新买的"), false);
});

test("自带设备报修时优先处理公寓插座或当前危险，否定危险无需升级", () => {
  for (const message of ["我买的电脑开不了机，房间插座会不会坏了", "我买的电脑正在冒烟", "我带来的电饭煲着火了", "我买的手机起火了"]) {
    assert.equal(personalDeviceReply(message), null, message);
  }
  assert.equal(describesDanger("电饭煲着火了"), true);
  assert.equal(describesDanger("没起火，但是还有焦味"), true);
  assert.equal(describesDanger("没有着火或冒烟"), false);
  assert.match(personalDeviceReply("我买的电脑开不了机，插座没有问题，也没冒烟"), /售后/);
});

test("仅将主动查单、问进度和指定单号识别为工单查询", () => {
  for (const message of ["查工单 2。", "请帮我查一下上次的工单", "工单 #2", "工单 #2 现在什么情况？", "上次报修有进展吗？", "师傅什么时候来"]) {
    assert.equal(requestsOrderStatus(message), true, message);
  }
  for (const message of ["我买的电脑开不了机", "不要查旧工单", "帮我新建一个工单", "这次报修不用看工单", "别报旧单，空调坏了", "查一下电脑保修日期", "能不能帮我看看电脑坏了怎么申请工单"]) {
    assert.equal(requestsOrderStatus(message), false, message);
  }
});
