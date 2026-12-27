<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import StoryCard from '$lib/components/StoryCard.svelte';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import { sendEvent } from '$lib/userEvents.js';
	import type { PageProps } from './$types.js';

	let { data }: PageProps = $props();
	let selected = $derived([...data.profile.followedTopics]);
	let keywords = $derived(data.profile.followedKeywords.join(', '));
	let saving = $state(false);
	let message = $state('');
	let hidden = $state<number[]>([]);
	let dismissError = $state('');
	const items = $derived(data.items.filter((item) => !hidden.includes(item.id)));

	async function save(event: SubmitEvent) {
		event.preventDefault();
		saving = true;
		message = '';
		try {
			const response = await fetch(resolve('/api/preferences'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ followedTopics: selected, followedKeywords: keywords.split(',') })
			});
			if (!response.ok) throw new Error();
			await invalidateAll();
			message = 'Huvid salvestatud.';
		} catch {
			message = 'Huvide salvestamine ebaõnnestus. Proovi uuesti.';
		} finally {
			saving = false;
		}
	}

	async function dismiss(id: number) {
		dismissError = '';
		hidden.push(id);
		if (!(await sendEvent(id, 'dismiss'))) {
			hidden = hidden.filter((value) => value !== id);
			dismissError = 'Uudise peitmine ebaõnnestus. Proovi uuesti.';
		}
	}
</script>

<svelte:head><title>Sulle — Uudiste ülevaade</title></svelte:head>

<div class="page">
	<h1 class="page-title">Sulle</h1>
	<p class="mt-3 mb-7 text-lg text-(--muted)">
		Isikupärastatud avaliku sektori uudisvoog sinu huvide ja lugemisajaloo põhjal.
	</p>

	<details
		class="max-w-4xl rounded-2xl bg-(--hover-gray) px-5 sm:px-7"
		open={!data.profile.followedTopics.length && !data.profile.followedKeywords.length}
	>
		<summary class="flex items-center gap-3 py-5 font-semibold">
			<SlidersHorizontal size={19} />Huvide seaded<span
				class="ml-auto text-sm font-medium text-(--accent)"
			></span>
		</summary>
		<form onsubmit={save} class="pb-5">
			<fieldset disabled={saving}>
				<legend class="mb-2 text-sm text-(--muted)">Vali teemad, mida soovid jälgida</legend>
				<div class="flex flex-wrap gap-2">
					{#each data.topics as topic (topic.slug)}
						<label class="cursor-pointer">
							<input
								type="checkbox"
								class="peer sr-only"
								value={topic.slug}
								bind:group={selected}
							/>
							<span
								class="block rounded-full border border-(--line) bg-(--paper) px-4 py-2 text-sm peer-checked:border-(--ink) peer-checked:bg-(--ink) peer-checked:text-(--paper) peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2"
							>
								{topic.label}
							</span>
						</label>
					{/each}
				</div>
				<label for="keywords" class="mt-5 mb-2 block text-sm">
					Märksõnad (kuni 15, eralda komadega)
				</label>
				<div class="flex flex-col gap-3 sm:flex-row">
					<input
						id="keywords"
						class="min-w-0 flex-1 rounded-xl border border-(--line) bg-(--paper) px-3 py-2"
						placeholder="taastuvenergia, Tartu, riigihanked"
						bind:value={keywords}
					/>
					<button class="btn primary disabled:opacity-60" type="submit">
						{saving ? 'Salvestan…' : 'Salvesta huvid'}
					</button>
				</div>
			</fieldset>
		</form>
	</details>
	<p role="status" class="mt-2 text-sm text-(--accent) empty:hidden">{message}</p>

	<p role="alert" class="mt-4 empty:hidden">{dismissError}</p>
	<h2 class="section-title mt-10 mb-5">Soovitatud uudised</h2>
	<ol class="story-grid">
		{#each items as item (item.id)}
			<li>
				<StoryCard {item} personal details />
				<div class="mt-3 flex items-start justify-between gap-2 text-sm text-(--muted)">
					<ul aria-label="Soovituse põhjused" class="mt-2 text-(--accent)">
						{#each item.reasons as reason (reason)}
							<li>{reason}</li>
						{/each}
					</ul>
					<button
						type="button"
						class="flex items-center gap-2 py-2 hover:text-white"
						onclick={() => dismiss(item.id)}
					>
						<EyeOff size={16} />Peida
					</button>
				</div>
			</li>
		{:else}
			<li class="col-span-full text-(--muted)">
				Praegu pole siin uudiseid. Sirvi <a href={resolve('/topics')} class="underline">
					kõiki teemasid
				</a>.
			</li>
		{/each}
	</ol>
</div>

<style>
	summary span::before {
		content: 'Ava';
	}
	details[open] summary span::before {
		content: 'Sulge';
	}
</style>
