<template>
  <div class="actorTaskPermit">
    <label>允许行动<select :aria-label="`${label}允许行动`" :value="mode" @change="setMode(($event.target as HTMLSelectElement).value)"><option value="any">走近、看向或等待</option><option value="look">看向或等待</option><option value="walk">走近或等待</option><option value="wait">只等待</option></select></label>
    <label>限定目标<select :aria-label="`${label}许可目标`" :value="modelValue.target ?? ''" @change="change({ target: ($event.target as HTMLSelectElement).value || null })"><option value="">当前感知范围内的目标</option><option v-for="target in targets" :key="target.id" :value="target.id">{{ target.name }}</option></select></label>
    <label>必须拥有的观察<select :aria-label="`${label}条件观察`" :value="modelValue.observationId ?? ''" @change="change({ observationId: ($event.target as HTMLSelectElement).value || null })"><option value="">不要求观察记录</option><option v-for="event in observations" :key="event.id" :value="event.id">#{{ event.seq }} {{ event.payload.text }}</option></select></label>
    <label><input type="checkbox" :aria-label="`${label}完成后等待`" :checked="modelValue.stopAfterSuccess" :disabled="!modelValue.target || mode === 'any' || mode === 'wait'" @change="change({ stopAfterSuccess: ($event.target as HTMLInputElement).checked })" />最近本人已完成指定行动后只允许等待</label>
    <p>条件由程序核验；目标文字不会自动转成执行条件。模型理由仅供参考。</p>
    <p v-if="modelValue.observationId && !observations.some(event => event.id === modelValue.observationId)">指定观察不在当前分支的记录列表内；条件会继续保留并由程序拒绝未满足的行动。</p>
  </div>
</template>
<script setup lang="ts">
import { computed } from "vue";
import type { ActorTaskContract, WorldHistoryEvent } from "./worldHistoryClient";
const props = defineProps<{ modelValue: ActorTaskContract; label: string; targets: { id: string; name: string }[]; observations: WorldHistoryEvent[] }>();
const emit = defineEmits<{ "update:modelValue": [value: ActorTaskContract] }>();
const mode = computed(() => props.modelValue.allowedKinds.length === 3 ? "any" : props.modelValue.allowedKinds.find(kind => kind !== "wait") ?? "wait");
function change(patch: Partial<ActorTaskContract>) {
  const value = { ...props.modelValue, ...patch };
  if (!value.target || value.allowedKinds.filter(kind => kind !== "wait").length !== 1) value.stopAfterSuccess = false;
  emit("update:modelValue", value);
}
function setMode(value: string) { change({ allowedKinds: value === "any" ? ["walk", "look", "wait"] : value === "wait" ? ["wait"] : [value as "walk" | "look", "wait"] }); }
</script>
<style scoped lang="scss">
.actorTaskPermit { display: grid; gap: 6px; padding: 7px; border-left: 2px solid var(--el-border-color); label { display: grid; gap: 4px; } input[type="checkbox"] { width: auto; } p { margin: 0; } }
</style>
