<template>
  <section class="worldHistoryPanel" aria-label="世界历史与分支">
    <stageServiceStatus v-if="view" :client="client" />
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="!state && missingSession && view">首次使用此片场，请保存首个检查点。它会建立独立历史，不读取其他项目的分支或观察。</p>
    <div v-if="view !== 'actor' || !state" class="historyActions"><button v-if="state || missingSession" type="button" :disabled="working || disabled" @click="save">{{ state ? '保存检查点' : '保存首个检查点' }}</button><button type="button" :disabled="working" @click="refresh">刷新历史</button></div>
    <template v-if="state">
      <actorDialoguePanel v-if="view !== 'history'" :client="client" :state="state" :actors="actors" :selectedActor="actorId" :disabled="disabled || working || planning || executing || autoState.running" :begin="begin" :finish="finish" :capture="capture" :transfer="transfer" :refresh="refresh" />
      <p>当前：{{ branchName(state.cursor.branch) }} · 版本 {{ state.cursor.revision }} · 任务代次 {{ state.cursor.generation }}</p>
      <button v-if="state.pending" type="button" :disabled="working || disabled" @click="cancelRestore">取消未完成的恢复</button>
      <template v-if="view !== 'actor'">
      <label>分支<select v-model="branchId" aria-label="历史分支" :disabled="working" @change="selectBranch"><option v-for="branch in state.branches" :key="branch.id" :value="branch.id">{{ branch.name }}</option></select></label>
      <label>检查点<select v-model="checkpointId" aria-label="历史检查点" :disabled="working" @change="readEvents"><option v-for="point in branchPoints" :key="point.id" :value="point.id">#{{ point.seq }} · {{ point.created_at }}</option></select></label>
      <div class="historyActions"><button type="button" :disabled="working || disabled || !checkpointId" @click="restoreSelected">恢复检查点</button><button type="button" :disabled="working || disabled || !checkpointId" @click="fork">从检查点分支</button></div>
      <label>分支名称<input v-model="branchNameInput" aria-label="新历史分支名称" maxlength="80" :disabled="working" /></label>
      <label>角色<select v-model="actorId" aria-label="历史角色" :disabled="working" @change="readEvents"><option value="">全部事件</option><option v-for="actor in actors" :key="actor.id" :value="actor.id">{{ actor.name }}</option></select></label>
      </template>
      <template v-if="view !== 'history' && actorId && state.controls[actorId]">
        <p>控制权：{{ state.controls[actorId]!.owner === 'human' ? '真人' : '自动' }} · epoch {{ state.controls[actorId]!.epoch }}</p>
        <button type="button" :disabled="working || disabled" @click="transfer">{{ state.controls[actorId]!.owner === 'human' ? '交还自动控制' : '真人接管' }}</button>
        <label>角色观察<input v-model="observation" aria-label="角色私有观察内容" maxlength="4000" :disabled="working" /></label>
        <button type="button" :disabled="working || disabled || !observation.trim()" @click="observe">记录私有观察</button>
        <label>角色目标<input v-model="objective" aria-label="角色下一步目标" maxlength="1000" :disabled="planning || autoState.running" /></label>
        <fieldset :disabled="working || disabled || planning || executing || autoState.running"><actorTaskPermit v-model="primaryContract" label="当前角色" :targets="targets.filter(target => target.id !== actorId)" :observations="permitObservations" /></fieldset>
        <button type="button" :disabled="working || disabled || planning || executing || autoState.running || state.controls[actorId]!.owner !== 'ai' || !objective.trim()" @click="propose">{{ planning ? '模型正在读取角色观察' : '生成下一步行动提案' }}</button>
        <p v-if="proposal && proposal.actor === actorId && !executing" role="status">尚未执行：{{ proposal.intent.kind }}{{ proposal.intent.target ? ` → ${actors.find(actor => actor.id === proposal!.intent.target)?.name ?? proposal.intent.target}` : '' }}。{{ proposal.intent.reason }}</p>
        <p v-if="proposal?.authorization && proposal.actor === actorId" role="status">程序许可：{{ proposal.authorization.reason }}</p>
        <button v-if="proposal && proposal.actor === actorId" type="button" :disabled="working || disabled || executing || planning || autoState.running" @click="executeProposal">{{ executing ? '正在执行并观察现场' : '执行这一步行动' }}</button>
        <p v-if="feedback && feedbackActor === actorId" role="status">{{ feedback.text }}{{ feedback.succeeded ? '' : ` ${feedback.reason}` }}</p>
        <label>最多执行步数<input v-model.number="stepLimit" type="number" aria-label="连续决策步数上限" min="1" max="8" :disabled="autoState.running" /></label>
        <button type="button" :disabled="working || disabled || planning || executing || autoState.running || state.controls[actorId]!.owner !== 'ai' || !objective.trim()" @click="runAuto">开始连续决策</button>
        <button type="button" :disabled="working || disabled || planning || executing || autoState.running || state.controls[actorId]!.owner !== 'ai' || !objective.trim()" @click="runSage">通过 Sage 委托执行一步</button>
        <actorVoiceInput :disabled="working || disabled || planning || executing || autoState.running || state.controls[actorId]!.owner !== 'ai'" :binding="voiceBinding" @captured="captureVoice" @active="active => { if (active) voiceDraft = undefined; }" />
        <p v-if="voiceDraft">已准备语音指令{{ voiceDraft.takeId ? '，原始录音已写入当前 Take 时间轴' : '；当前未录制 Take' }}。尚未执行。</p>
        <button v-if="voiceDraft" type="button" :disabled="working || disabled || planning || executing || autoState.running" @click="runVoice">通过 Sage 执行这段语音</button>
      </template>
      <p v-if="view === 'actor' && actorId && !state.controls[actorId]">该角色尚未登记到当前检查点，请先保存检查点。</p>
      <fieldset v-if="view !== 'history'" :disabled="working || disabled || planning || executing || autoState.running">
        <legend>多角色轮流行动</legend>
        <p>每人使用自己的目标与观察；选择等待的角色退出本轮，其他角色继续。</p>
        <div v-for="actor in actors" :key="actor.id" class="castTask">
          <label><input v-model="castActorIds" type="checkbox" :value="actor.id" :aria-label="`参与调度 ${actor.name}`" :disabled="state.controls[actor.id]?.owner !== 'ai'" />{{ actor.name }}{{ state.controls[actor.id]?.owner !== 'ai' ? '（需交还自动控制）' : '' }}</label>
          <input v-if="castActorIds.includes(actor.id)" v-model="castObjectives[actor.id]" :aria-label="`调度目标 ${actor.name}`" maxlength="1000" placeholder="填写这个角色自己的目标" />
          <actorTaskPermit v-if="castActorIds.includes(actor.id)" :modelValue="castContracts[actor.id] ?? defaultContract()" @update:modelValue="castContracts[actor.id] = $event" :label="actor.name" :targets="targets.filter(target => target.id !== actor.id)" :observations="permitObservations" />
        </div>
        <label>本轮总行动上限<input v-model.number="castLimit" type="number" aria-label="多角色总行动上限" :min="Math.max(1, castActorIds.length)" max="8" /></label>
        <button type="button" :disabled="!castReady" @click="runCast">开始多角色调度</button>
      </fieldset>
      <button v-if="autoState.running" type="button" @click="stopAuto">停止连续决策</button>
      <p v-if="autoState.running">当前行动角色：{{ actors.find(actor => actor.id === autoState.actor)?.name ?? autoState.actor }}</p>
      <p v-if="autoState.message" role="status">{{ autoState.message }}</p>
      <ol v-if="autoState.results.length" aria-label="连续决策实际结果"><li v-for="result in autoState.results" :key="result.taskId">{{ actors.find(actor => actor.id === result.actor)?.name ?? result.actor }}：{{ result.feedback.text }}</li></ol>
      <ol v-if="view !== 'actor'" aria-label="检查点事件"><li v-for="event in events" :key="event.id">#{{ event.seq }} {{ event.type }}{{ event.payload.text ? `：${event.payload.text}` : '' }}</li></ol>
      <button v-if="view !== 'actor' && events.length" type="button" :disabled="working" @click="moreEvents">加载后续事件</button>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import type { ActorFeedback, ActorProposal, ActorTaskContract, WorldHistoryClient, WorldHistoryEvent, WorldHistoryState } from "./worldHistoryClient";
import actorTaskPermit from "./actorTaskPermit.vue";
import actorVoiceInput from "./actorVoiceInput.vue";
import stageServiceStatus from "./stageServiceStatus.vue";
import actorDialoguePanel from "./actorDialoguePanel.vue";
import type { VoiceAudio, TakeRecordingClock } from "./worldVoice";
import type { WorldSnapshot } from "./worldSnapshot";
import type { ActorSessionState, ActorSessionTask } from "./worldActorSession";
const props = defineProps<{ client: WorldHistoryClient; disabled: boolean; view?: "actor" | "history"; selectedActor?: string; takeRecording?: TakeRecordingClock; actors: { id: string; name: string }[]; targets: { id: string; name: string }[]; begin: () => Promise<void>; finish: () => void; capture: () => Promise<WorldSnapshot>; restore: (world: WorldSnapshot) => Promise<void>; control: (actor: string, owner: "human" | "ai", suspendedTracks: string[]) => Promise<string[]>; execute: (proposal: ActorProposal) => Promise<ActorFeedback>; autoState: ActorSessionState; runAuto: (actor: string | readonly ActorSessionTask[], objective: string, limit: number, source?: "direct" | "sage") => Promise<void>; stopAuto: () => Promise<void> }>();
const state = shallowRef<WorldHistoryState>();
const missingSession = ref(false);
const emit = defineEmits<{ state: [value: WorldHistoryState] }>();
const working = ref(false), message = ref(""), branchId = ref(""), checkpointId = ref(""), actorId = ref(""), branchNameInput = ref("新分支"), observation = ref("");
const events = shallowRef<WorldHistoryEvent[]>([]);
const objective = ref(""), planning = ref(false), proposal = shallowRef<ActorProposal>();
const executing = ref(false), feedback = shallowRef<ActorFeedback>();
const stepLimit = ref(3), feedbackActor = ref("");
const voiceDraft = shallowRef<{ audio: VoiceAudio; actor: string; requestId: string; fence: { branch: string; generation: number; epoch: number }; takeId?: string }>();
const castActorIds = ref<string[]>([]), castObjectives = ref<Record<string, string>>({}), castLimit = ref(4);
function defaultContract(): ActorTaskContract { return { allowedKinds: ["walk", "look", "wait"], target: null, observationId: null, stopAfterSuccess: false }; }
const primaryContract = ref<ActorTaskContract>(defaultContract()), castContracts = ref<Record<string, ActorTaskContract>>({}), permitObservations = shallowRef<WorldHistoryEvent[]>([]);

const voiceBinding = computed(() => JSON.stringify([actorId.value, state.value?.cursor.branch, state.value?.cursor.generation, state.value?.controls[actorId.value]?.epoch, primaryContract.value, props.takeRecording?.id]));
watch(voiceBinding, () => { voiceDraft.value = undefined; });
watch([actorId, objective, primaryContract], () => { proposal.value = undefined; }, { deep: true });
const castReady = computed(() => castActorIds.value.length >= 2 && castActorIds.value.length <= 8 && Number.isInteger(castLimit.value) && castLimit.value >= castActorIds.value.length && castLimit.value <= 8 && castActorIds.value.every(id => props.actors.some(actor => actor.id === id) && state.value?.controls[id]?.owner === "ai" && castObjectives.value[id]?.trim()));
const branchPoints = computed(() => state.value?.checkpoints.filter(point => point.branch === branchId.value) ?? []);
function branchName(id: string) { return state.value?.branches.find(branch => branch.id === id)?.name ?? id; }
let eventVersion = 0;
watch(() => [props.selectedActor, props.view], () => { if (props.selectedActor && props.view === "actor") { actorId.value = props.selectedActor; void readEvents(); } }, { immediate: true });
async function readEvents() {
  const version = ++eventVersion;
  events.value = [];
  if (!checkpointId.value) return;
  try { const result = await props.client.history(checkpointId.value, actorId.value || undefined); if (version === eventVersion) events.value = result.events; }
  catch (error) { if (version === eventVersion) message.value = String(error); }
}
async function moreEvents() {
  const version = ++eventVersion;
  try { const next = await props.client.history(checkpointId.value, actorId.value || undefined, events.value.at(-1)?.seq); if (version === eventVersion) { const ids = new Set(events.value.map(event => event.id)); events.value = [...events.value, ...next.events.filter(event => !ids.has(event.id))]; } }
  catch (error) { if (version === eventVersion) message.value = String(error); }
}
function selectBranch() { checkpointId.value = state.value?.branches.find(branch => branch.id === branchId.value)?.head_checkpoint ?? ""; void readEvents(); }
async function refresh() {
  missingSession.value = false;
  try {
    state.value = await props.client.status();
    emit("state", state.value);
    const activeHead = state.value.branches.find(branch => branch.id === state.value!.cursor.branch)?.head_checkpoint;
    permitObservations.value = activeHead ? (await props.client.history(activeHead, undefined, -1, 500)).events.filter(event => event.type === "observation") : [];
    if (proposal.value && (JSON.stringify(proposal.value.cursor) !== JSON.stringify(state.value.cursor) || state.value.controls[proposal.value.actor]?.owner !== "ai")) proposal.value = undefined;
    if (!state.value.branches.some(branch => branch.id === branchId.value)) branchId.value = state.value.cursor.branch;
    if (!state.value.checkpoints.some(point => point.id === checkpointId.value && point.branch === branchId.value)) selectBranch();
    await readEvents();
  } catch (error) {
    if ((error as { status?: number }).status === 404) { state.value = undefined; missingSession.value = true; message.value = "尚未建立历史会话，可保存当前世界作为第一个检查点。"; }
    else { message.value = error instanceof Error ? error.message : "历史服务暂不可用"; }
  }
}
async function run(operation: () => Promise<void>) {
  if (working.value) return;
  working.value = true; let started = false;
  try { await props.begin(); started = true; if (state.value) state.value = await props.client.status(); await operation(); await refresh(); }
  catch (error) { message.value = error instanceof Error ? error.message : "历史操作失败"; }
  finally { if (started) props.finish(); working.value = false; }
}
async function save() {
  if (!state.value && !missingSession.value) { await refresh(); if (!state.value && !missingSession.value) return; }
  await run(async () => { const world = await props.capture(); if (state.value) await props.client.save(state.value.cursor, world); else await props.client.initialize(world); checkpointId.value = ""; message.value = "世界、事件与控制权已一起保存。"; });
}
async function restorePoint(id: string) {
  const previous = await props.capture();
  const prepared = await props.client.prepareRestore(state.value!.cursor, id);
  try { await props.restore(prepared.checkpoint.world); await props.client.finishRestore(prepared.ticket, true); branchId.value = prepared.checkpoint.branch; checkpointId.value = ""; message.value = "分支现场已恢复，旧任务凭据已失效。"; }
  catch (error) {
    try { await props.restore(previous); await props.client.finishRestore(prepared.ticket, false); }
    catch (rollbackError) { throw new Error(`恢复未完成，请刷新历史检查待恢复状态：${String(rollbackError)}`); }
    throw error;
  }
}
async function restoreSelected() { await run(() => restorePoint(checkpointId.value)); }
async function fork() { await run(async () => { const result = await props.client.fork(state.value!.cursor, checkpointId.value, branchNameInput.value.trim()); await refresh(); await restorePoint(result.checkpointId); }); }
async function cancelRestore() { await run(async () => { await props.client.finishRestore(state.value!.pending!, false); message.value = "未完成的恢复已取消，旧任务仍保持失效。"; }); }
async function transfer() { await run(async () => {
  state.value = await props.client.status();
  const current = state.value!.controls[actorId.value]!;
  const owner = current.owner === "human" ? "ai" : "human";
  const previous = await props.capture();
  try {
    const suspendedTracks = await props.control(actorId.value, owner, current.suspendedTracks ?? []);
    await props.client.save(state.value!.cursor, await props.capture(), { type: "transfer", actor: actorId.value, owner, suspendedTracks });
    checkpointId.value = ""; message.value = "控制权与现场已提交；此前任务凭据已失效。";
  } catch (error) { await props.restore(previous); throw error; }
}); }
async function observe() { await run(async () => { await props.client.save(state.value!.cursor, await props.capture(), { type: "observation", text: observation.value.trim(), observers: [actorId.value] }); observation.value = ""; checkpointId.value = ""; message.value = "观察已写入该角色的历史视图。"; }); }
async function propose() {
  if (planning.value || executing.value || working.value || props.disabled || !state.value) return;
  const actor = actorId.value, goal = objective.value.trim();
  planning.value = true; proposal.value = undefined;
  try {
    let prepared = false;
    await run(async () => {
      state.value = await props.client.status();
      if (state.value.controls[actor]?.owner !== "ai") throw new Error("请先交还角色控制权");
      await props.client.save(state.value.cursor, await props.capture());
      prepared = true;
    });
    if (!prepared) return;
    const cursor = state.value!.cursor;
    message.value = "正在请求模型行动提案；等待期间仍可真人接管。";
    const result = await props.client.actorPlan(cursor, actor, goal, crypto.randomUUID(), undefined, primaryContract.value);
    await props.client.validateLease(result.token);
    if (actorId.value === actor) proposal.value = result;
    message.value = "模型提案已收到，尚未执行动作。";
  } catch (error) { message.value = error instanceof Error ? error.message : "角色提案失败"; }
  finally { planning.value = false; }
}
async function executeProposal() {
  if (!proposal.value || executing.value || working.value || props.disabled) return;
  const current = proposal.value;
  executing.value = true; feedback.value = undefined;
  try {
    feedback.value = await props.execute(current);
    feedbackActor.value = current.actor;
    proposal.value = undefined;
    message.value = "实际行动结果已写入角色历史；下一次决策会读取反馈。";
  } catch (error) { proposal.value = undefined; message.value = error instanceof Error ? error.message : "行动未完成"; }
  finally { executing.value = false; await refresh(); }
}
async function runSage() {
  message.value = ""; proposal.value = undefined; feedback.value = undefined;
  try { await props.runAuto([{ actor: actorId.value, objective: objective.value, contract: primaryContract.value }], "", 1, "sage"); }
  catch (error) { message.value = error instanceof Error ? error.message : "Sage 委托未完成"; }
  await refresh();
}
async function captureVoice(value: { audio: VoiceAudio; startedAt: number; source: "microphone" | "file"; binding: string }) {
  try {
    const current = await props.client.status(), actor = actorId.value, control = current.controls[actor];
    if (value.binding !== voiceBinding.value || !control || control.owner !== "ai" || current.pending || current.cursor.branch !== state.value?.cursor.branch || current.cursor.generation !== state.value?.cursor.generation || control.epoch !== state.value?.controls[actor]?.epoch) throw new Error("录音期间现场或角色控制权发生变化，请重新录入。");
    const clock = props.takeRecording;
    const requestId = crypto.randomUUID();
    if (clock) await props.client.takeAttachVoice(clock.id, requestId, actor, control.epoch, current.cursor, Math.max(0, Math.round((value.startedAt - clock.startedAt) * 1000)), value.audio);
    if (value.binding !== voiceBinding.value) throw new Error("语音绑定已变化，请重新录入。");
    voiceDraft.value = { audio: value.audio, actor, requestId, fence: { branch: current.cursor.branch, generation: current.cursor.generation, epoch: control.epoch }, takeId: clock?.id };
    message.value = value.source === "file" ? "录音文件已放置到当前 Take 时刻；不是本次麦克风实录。" : "麦克风录音已准备，点击提交后执行一步。";
  } catch (error) { voiceDraft.value = undefined; message.value = error instanceof Error ? error.message : "语音录入失败"; }
}
async function runVoice() {
  const voice = voiceDraft.value; if (!voice || working.value || props.disabled || planning.value || executing.value || props.autoState.running) return;
  voiceDraft.value = undefined; proposal.value = undefined; feedback.value = undefined;
  try { await props.runAuto([{ actor: voice.actor, objective: "根据语音委托中的舞台指令提出一步合法行动；无法理解或无法执行时等待。", contract: primaryContract.value, audio: voice.audio, voiceRequestId: voice.requestId, voiceFence: voice.fence }], "", 1, "sage"); }
  catch (error) { message.value = error instanceof Error ? error.message : "语音委托未完成"; }
  await refresh();
}
async function runCast() {
  if (!castReady.value || working.value || props.disabled || planning.value || executing.value || props.autoState.running) return;
  proposal.value = undefined; feedback.value = undefined; message.value = "";
  const tasks = castActorIds.value.map(actor => ({ actor, objective: castObjectives.value[actor]!, contract: castContracts.value[actor] ?? defaultContract() }));
  try { await props.runAuto(tasks, "", castLimit.value); }
  catch (error) { message.value = String(error); }
  finally { await refresh(); }
}
async function runAuto() {
  if (working.value || props.disabled || planning.value || executing.value || props.autoState.running) return;
  proposal.value = undefined;
  try { await props.runAuto([{ actor: actorId.value, objective: objective.value, contract: primaryContract.value }], "", stepLimit.value); }
  catch (error) { message.value = String(error); }
  finally { await refresh(); }
}
async function stopAuto() {
  try { await props.stopAuto(); message.value = "连续决策已停止，旧任务凭据已失效。"; }
  catch (error) { message.value = `本地行动已停止，历史提交未完成：${String(error)}`; }
  finally { await refresh(); }
}
onMounted(refresh);
defineExpose({ save, refresh });
</script>

<style scoped lang="scss">
.worldHistoryPanel { display: grid; gap: 10px; max-height: 70vh; overflow: auto; font-size: 12px;
  p { margin: 0; line-height: 1.6; } label { display: grid; gap: 5px; }
  input, select { width: 100%; padding: 6px; box-sizing: border-box; border: 1px solid var(--el-border-color); border-radius: 5px; color: var(--el-text-color-primary); background: var(--el-bg-color); }
  button { padding: 6px 9px; border: 1px solid var(--el-border-color); border-radius: 5px; cursor: pointer; color: var(--el-text-color-primary); background: var(--el-fill-color-light); &:disabled { opacity: .45; cursor: default; } }
  .historyActions { display: flex; gap: 8px; } ol { margin: 0; padding-left: 20px; max-height: 150px; overflow: auto; }
  fieldset { display: grid; gap: 8px; margin: 0; min-width: 0; border: 1px solid var(--el-border-color); border-radius: 5px;
    .castTask { display: grid; gap: 5px; label { display: flex; align-items: center; } input[type="checkbox"] { width: auto; } }
  }
}
</style>
