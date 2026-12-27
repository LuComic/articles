<script lang="ts">
	import { resolve } from '$app/paths';
	import Search from '@lucide/svelte/icons/search';
	let { query }: { query: string } = $props();
</script>

<form
	action={resolve('/search')}
	method="GET"
	role="search"
	aria-label="Uudiste otsing"
	class="flex max-w-3xl items-center gap-3 rounded-full bg-(--hover-gray) p-2 pl-5 focus-within:ring-2 focus-within:ring-(--accent)"
>
	<Search size={21} class="text-(--muted)" />
	{#key query}
		<input
			type="search"
			name="q"
			value={query}
			aria-label="Otsi uudiseid"
			class="min-w-0 flex-1 text-base outline-none focus-visible:outline-none"
			placeholder="Märksõna, teema või allikas"
		/>
	{/key}
	<button class="btn primary min-h-11 px-5" type="submit">Otsi</button>
</form>
