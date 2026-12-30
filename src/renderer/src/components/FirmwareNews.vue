<script setup lang="ts">
import { computed, ref } from 'vue'
import { firmwareNews, type FirmwareChange, type ReleaseGroup } from '../firmwareNews'

/** What the editor's firmware adds: open is only the newest release that the MP8 doesn't have. */
const props = defineProps<{ changes: FirmwareChange[]; version: string | null }>()

const news = computed(() => firmwareNews(props.changes, props.version))
const count = (groups: ReleaseGroup[]): number => groups.reduce((n, g) => n + g.changes.length, 0)
const additions = (n: number): string => `${n} ${n === 1 ? 'addition' : 'additions'}`

const showInstalled = ref(false)
const groups = computed(() => [
  ...news.value.fresh.map((g, i) => ({ ...g, id: `new ${g.title}`, first: i === 0 })),
  ...(showInstalled.value ? news.value.installed : []).map((g) => ({
    ...g,
    id: `has ${g.title}`,
    first: false
  }))
])
/** Entries the user opened or closed; the others follow `first`. */
const toggled = ref<Record<string, boolean>>({})
const isOpen = (g: { id: string; first: boolean }): boolean => toggled.value[g.id] ?? g.first
</script>

<template>
  <div class="news">
    <div class="muted small">
      {{
        !news.fresh.length
          ? 'Your MP8 has the newest version.'
          : version
            ? 'New for your MP8'
            : 'What it adds'
      }}
    </div>
    <template v-for="(g, i) in groups" :key="g.id">
      <div v-if="i === news.fresh.length" class="muted small">Already on your MP8</div>
      <button
        class="news-release"
        :aria-expanded="isOpen(g)"
        @click="toggled = { ...toggled, [g.id]: !isOpen(g) }"
      >
        {{ isOpen(g) ? '▾' : '▸' }} <b>{{ g.title }}</b>
        <span class="muted">{{ additions(g.changes.length) }}</span>
      </button>
      <ul v-if="isOpen(g)" class="small">
        <li v-for="c in g.changes" :key="c.title">
          <b>{{ c.title }}</b>
          <div class="muted">{{ c.about }}</div>
        </li>
      </ul>
    </template>
    <button
      v-if="news.installed.length && !showInstalled"
      class="news-release"
      aria-expanded="false"
      @click="showInstalled = true"
    >
      ▸ <b>Already on your MP8</b>
      <span class="muted">{{ additions(count(news.installed)) }}</span>
    </button>
  </div>
</template>
