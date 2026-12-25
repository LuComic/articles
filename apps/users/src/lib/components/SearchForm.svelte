<script lang="ts">
	import { resolve } from '$app/paths';
	let { query, label }: { query: string; label: string } = $props();
</script>

<form
	action={resolve('/search')}
	method="GET"
	role="search"
	aria-label={label}
	class="flex min-w-0 gap-2"
>
	{#key query}
		<input
			type="search"
			name="q"
			value={query}
			aria-label="Otsi uudiseid"
			class="min-w-0 flex-1 rounded-sm border border-(--line) px-3 py-2 text-base"
			placeholder="Otsi uudiseid"
		/>
	{/key}
	<button
		class="rounded-sm bg-(--ink) px-4 py-2 text-sm font-medium text-(--paper) transition-colors hover:bg-(--muted)"
		type="submit"
	>
		Otsi
	</button>
</form>
