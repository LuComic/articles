<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import SearchForm from './SearchForm.svelte';
</script>

<header
	class="grid items-center gap-x-6 gap-y-3 border-b border-(--line) pb-4 sm:grid-cols-[auto_1fr_auto]"
>
	<a href={resolve('/')} class="display-font text-xl hover:underline">Uudiste ülevaade</a>
	<div class="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto">
		<SearchForm query={page.url.searchParams.get('q') ?? ''} label="Saidi otsing" />
	</div>
	<nav
		aria-label="Peamenüü"
		class="col-start-2 row-start-1 flex gap-4 justify-self-end text-sm text-(--muted) sm:col-start-auto sm:row-start-auto"
	>
		<a href={resolve('/topics')} class="hover:underline">Teemad</a>
		<a
			href={resolve('/for-you')}
			aria-current={page.url.pathname === resolve('/for-you') ? 'page' : undefined}
			class="hover:underline aria-[current=page]:font-semibold aria-[current=page]:text-(--ink)"
		>
			Sulle
		</a>
	</nav>
</header>
