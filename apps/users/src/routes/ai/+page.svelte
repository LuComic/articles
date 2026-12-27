<script lang="ts">
	import Collection from '$lib/components/Collection.svelte';
	import type { PageProps } from './$types.js';
	let { data }: PageProps = $props();
</script>

<Collection {data} ai />
