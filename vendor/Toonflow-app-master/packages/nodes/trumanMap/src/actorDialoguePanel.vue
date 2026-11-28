<template>
  <section class="actorDialoguePanel" aria-label="角色交流与真人改词">
    <h3>角色交流与真人改词</h3>
    <p>人物各自读取自己的设定与听到的台词。当前使用文字，12 米内听众可听见，不模拟墙体遮挡。</p>
    <div class="roster">
      <label>演员一<select v-model="firstActor" aria-label="交流演员一" :disabled="busy"><option v-for="actor in actors" :key="actor.id" :value="actor.id">{{ actor.name }}</option></select></label>
      <label>演员二<select v-model="secondActor" aria-label="交流演员二" :disabled="busy"><option v-for="actor in actors" :key="actor.id" :value="actor.id">{{ actor.name }}</option></select></label>
    </div>
    <details>
      <summary>人物设定、目标与私有知识</summary>
      <div v-for="actor in cast" :key="actor.id" class="profile">
        <strong>{{ actor.name }}</strong>
        <label>人物设定<textarea v-model="drafts[actor.id]!.persona" :aria-label="`人物设定 ${actor.name}`" maxlength="1200" :disabled="busy" /></label>
        <label>人物目标<textarea v-model="drafts[actor.id]!.objective" :aria-label="`人物目标 ${actor.name}`" maxlength="1200" :disabled="busy" /></label>
        <label>仅本人知道的事情<textarea v-model="drafts[actor.id]!.knowledge" :aria-label="`私有知识 ${actor.name}`" maxlength="1200" :disabled="busy" /></label>
        <label>禁止说出的词句（每行一项）<textarea v-model="drafts[actor.id]!.withheld" :aria-label="`保密词句 ${actor.name}`" maxlength="600" :disabled="busy || changing" /></label>
        <button type="button" :disabled="busy || changing || disabled" @click="saveProfile(actor.id)">保存 {{ actor.name }} 的设定</button>
      </div>
    </details>
    <label>本轮台词数<input v-model.number="turnLimit" type="number" aria-label="交流台词数上限" min="1" max="8" :disabled="busy" /></label>
    <button type="button" :disabled="busy || changing || disabled || !ready" @click="perform">{{ busy ? '正在演出' : '开始／继续角色交流' }}</button>
    <button v-if="busy" type="button" @click="interrupt">停止交流</button>
    <p role="status">{{ message }}</p>
    <ol aria-label="实际发生的角色台词">
      <li v-for="line in dialogue?.lines" :key="line.id"><strong>{{ name(line.payload.actor) }} · {{ line.payload.source === 'human' ? '真人' : 'AI' }}</strong><span>{{ line.payload.text }}</span><small>听众：{{ line.observers.map(name).join('、') }}</small></li>
    </ol>
    <div v-if="selectedActor && cast.some(actor => actor.id === selectedActor)" class="humanEntry">
      <p>当前接管角色：{{ name(selectedActor) }}</p>
      <button v-if="state.controls[selectedActor]?.owner === 'ai'" type="button" :disabled="disabled || changing" @click="takeover">我来演 {{ name(selectedActor) }}</button>
      <template v-else-if="state.controls[selectedActor]?.owner === 'human'">
        <label>替角色说一句话<textarea v-model="humanLine" aria-label="真人角色台词" maxlength="600" :disabled="changing" /></label>
        <button type="button" :disabled="disabled || changing || !humanLine.trim()" @click="speak">提交真人台词</button>
        <button type="button" :disabled="disabled || changing || !!humanLine.trim()" @click="handover">交还并继续演出</button>
        <small>先提交台词，再交还；未提交的文字不会成为剧情事件。</small>
      </template>
    </div>
    <button type="button" :disabled="busy || changing" @click="refreshPanel">读取当前分支的设定与台词</button>
  </section>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import type { CharacterProfile, DialogueState, WorldHistoryClient, WorldHistoryState } from "./worldHistoryClient";
import type { WorldSnapshot } from "./worldSnapshot";
const props = defineProps<{ client: WorldHistoryClient; state: WorldHistoryState; actors: { id: string; name: string }[]; selectedActor: string; disabled: boolean; begin: () => Promise<void>; finish: () => void; capture: () => Promise<WorldSnapshot>; transfer: () => Promise<void>; refresh: () => Promise<void> }>();
const firstActor = ref(""), secondActor = ref(""), turnLimit = ref(4), humanLine = ref(""), busy = ref(false), changing = ref(false), message = ref("");
const dialogue = shallowRef<DialogueState>();
const drafts = ref<Record<string, CharacterProfile>>({});
let controller: AbortController | undefined, pending: Promise<void> | undefined;
const cast = computed(() => props.actors.filter(actor => actor.id === firstActor.value || actor.id === secondActor.value));
const ready = computed(() => cast.value.length === 2 && firstActor.value !== secondActor.value && cast.value.every(actor => dialogue.value?.profiles[actor.id] && props.state.controls[actor.id]?.owner === "ai"));
function name(id: string) { return props.actors.find(actor => actor.id === id)?.name ?? id; }
watch(() => props.selectedActor, () => { humanLine.value = ""; });
watch(() => props.actors, actors => {
  firstActor.value ||= actors[0]?.id ?? ""; secondActor.value ||= actors[1]?.id ?? "";
  for (const actor of actors) drafts.value[actor.id] ??= { actor: actor.id, persona: "", objective: "", knowledge: "", withheld: "" };
}, { immediate: true });
watch(() => [props.state.cursor.branch, props.state.cursor.generation, ...cast.value.map(actor => `${actor.id}:${props.state.controls[actor.id]?.owner}:${props.state.controls[actor.id]?.epoch}`)].join("/"), () => {
  controller?.abort(); void reload(true);
});
async function reload(profiles = false) {
  try {
    dialogue.value = await props.client.dialogueState();
    if (profiles) for (const [id, profile] of Object.entries(dialogue.value.profiles)) drafts.value[id] = { ...profile };
  } catch (error) { message.value = error instanceof Error ? error.message : "读取台词失败"; }
}
async function refreshPanel() { await props.refresh(); await reload(true); }
async function capture() {
  let begun = false;
  try {
    await props.begin(); begun = true;
    const current = await props.client.status();
    await props.client.save(current.cursor, await props.capture());
  } finally { if (begun) props.finish(); }
}
async function saveProfile(actor: string) {
  changing.value = true;
  try { const current = await props.client.status(); await props.client.dialogueProfile(current.cursor, drafts.value[actor]!); await reload(); await props.refresh(); message.value = `${name(actor)} 的设定已保存到当前分支`; }
  catch (error) { message.value = String(error); }
  finally { changing.value = false; }
}
async function perform() {
  if (busy.value || changing.value || props.disabled || !ready.value) return;
  if (!Number.isInteger(turnLimit.value) || turnLimit.value < 1 || turnLimit.value > 8) { message.value = "本轮台词数应为 1–8"; return; }
  const signal = (controller = new AbortController()).signal;
  const roster = [firstActor.value, secondActor.value], limit = turnLimit.value;
  const fence = { branch: props.state.cursor.branch, generation: props.state.cursor.generation, epochs: roster.map(id => props.state.controls[id]!.epoch) };
  busy.value = true;
  pending = (async () => {
    try {
      for (let turn = 0; turn < limit; turn++) {
        signal.throwIfAborted();
        await capture(); signal.throwIfAborted();
        const current = await props.client.status(); signal.throwIfAborted();
        if (current.cursor.branch !== fence.branch || current.cursor.generation !== fence.generation || roster.some((id, i) => current.controls[id]?.owner !== "ai" || current.controls[id]?.epoch !== fence.epochs[i])) throw new Error("控制权或分支已变化，本轮已停止");
        await reload(); signal.throwIfAborted();
        const last = dialogue.value?.lines.at(-1)?.payload.actor;
        const actor = last === roster[0] ? roster[1]! : roster[0]!;
        message.value = `${name(actor)} 正在回应，可随时真人接管…`;
        const proposal = await props.client.dialoguePlan(current.cursor, actor, crypto.randomUUID(), signal);
        signal.throwIfAborted();
        await props.client.dialogueCommit(proposal); signal.throwIfAborted();
        await reload();
      }
      message.value = `本轮 ${limit} 句已完成，可接管改词或继续交流`;
    } catch (error) { message.value = signal.aborted ? "交流已停止；未提交的旧台词不会继续说出" : String(error); }
    finally { controller = undefined; busy.value = false; await reload(); await props.refresh(); }
  })();
  await pending;
}
async function interrupt() {
  controller?.abort();
  // Advance the same journal revision so a late model proposal cannot be committed.
  try { await capture(); } catch (error) { message.value = String(error); }
  await pending;
}
async function takeover() {
  controller?.abort(); changing.value = true;
  try { await props.transfer(); await pending; await reload(); }
  finally { changing.value = false; }
}
async function speak() {
  changing.value = true;
  try {
    await capture(); const current = await props.client.status();
    const lease = await props.client.lease(current.cursor, props.selectedActor, "human");
    await props.client.dialogueSpeak(lease.token, humanLine.value.trim(), crypto.randomUUID());
    humanLine.value = ""; await reload(); await props.refresh(); message.value = "真人台词已记录，实际听众将在下一次回应时读到";
  } catch (error) { message.value = String(error); }
  finally { changing.value = false; }
}
async function handover() {
  changing.value = true;
  try { await props.transfer(); await reload(); }
  finally { changing.value = false; }
  await perform();
}
onMounted(() => reload(true));
onBeforeUnmount(() => controller?.abort());
</script>
<style scoped>
.actorDialoguePanel{display:grid;gap:10px;border:1px solid #476153;border-radius:8px;padding:12px;background:#182923;color:#dce9df;font-size:12px}.actorDialoguePanel h3,.actorDialoguePanel p{margin:0;line-height:1.6}.actorDialoguePanel label{display:grid;gap:5px}.actorDialoguePanel input,.actorDialoguePanel select,.actorDialoguePanel textarea{box-sizing:border-box;width:100%;border:1px solid #496353;background:#101f19;color:#e1efe5;border-radius:5px;padding:7px;font:inherit}.actorDialoguePanel textarea{min-height:65px;resize:vertical}.actorDialoguePanel button{border:1px solid #668a71;border-radius:5px;background:#294b35;color:#e0f6e6;padding:8px;font:inherit;cursor:pointer}.actorDialoguePanel button:disabled{opacity:.45;cursor:default}.roster{display:grid;grid-template-columns:1fr 1fr;gap:8px}.profile,.humanEntry{display:grid;gap:8px;margin-top:12px}.actorDialoguePanel ol{display:grid;gap:12px;list-style:none;max-height:300px;overflow:auto;margin:0;padding:0}.actorDialoguePanel li{display:grid;gap:3px;border-bottom:1px solid #35513e;padding-bottom:9px;white-space:pre-wrap}.actorDialoguePanel small{color:#a4bcae;font-size:10px}.actorDialoguePanel summary{cursor:pointer}button:focus-visible,summary:focus-visible{outline:2px solid #b5e6c3;outline-offset:2px}
</style>
