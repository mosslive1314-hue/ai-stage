<template>
  <details class="stageServices" :open="!!error || (status && !status.history.ready)">
    <summary>服务连接 <span :class="{ unavailable: !!error || (status && !status.model.ready) }">{{ checking ? '检查中' : error ? '连接失败' : status ? (status.model.ready ? '模型可达' : '模型未连接') : '未检查' }}</span></summary>
    <p v-if="error" role="status">{{ error }}</p>
    <template v-if="status"><p><i :class="{ ready: status.history.ready }" />{{ status.history.message }}</p><p><i :class="{ ready: status.model.ready }" />{{ status.model.name || '文本模型' }} · {{ status.model.message }}</p><p><i :class="{ ready: status.sage.ready }" />{{ status.sage.message }}</p></template>
    <p>场景可独立保存；检查点和 Take 需要历史服务，角色决策另需文本模型。连接检查不代表语音理解或推理质量已验收。</p>
    <button type="button" :disabled="checking" @click="check">重新检查连接</button>
  </details>
</template>
<script setup lang="ts">
import { onMounted, ref, shallowRef } from "vue";
import type { StageServices, WorldHistoryClient } from "./worldHistoryClient";
const props = defineProps<{ client: WorldHistoryClient }>();
const status = shallowRef<StageServices>(), error = ref(""), checking = ref(false);
async function check() { if (checking.value) return; checking.value = true; error.value = ""; try { status.value = await props.client.services(); } catch (e) { status.value = undefined; error.value = e instanceof Error ? e.message : "服务检查失败"; } finally { checking.value = false; } }
onMounted(check);
</script>
<style scoped>
.stageServices{border:1px solid #3b5444;border-radius:7px;padding:10px 12px;margin-bottom:16px;color:#b3cbbb;font-size:11px;line-height:1.8}.stageServices summary{cursor:pointer;color:#d6e9dd;list-style:revert}.stageServices summary span{float:right;color:#a9cfb2}.stageServices p{margin:9px 0}.stageServices i{display:inline-block;width:5px;height:5px;border-radius:50%;background:#b78b69;margin-right:6px}.stageServices i.ready{background:#a8d4a6}.stageServices button{background:#263e2e;border:1px solid #45664e;border-radius:5px;color:#d2e5d6;padding:6px 10px;cursor:pointer;font:inherit}
.stageServices summary span.unavailable{color:#e1ac8b}
</style>
