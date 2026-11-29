<?php defined('PHOTO_API') || exit;
// Group by year of the album date (explicit date, else earliest photo, else creation), newest first.
$groups = [];
foreach ($albums as $album) {
    $date = $album['taken_at'] ?: ($album['first_taken_at'] ?: $album['created_at']);
    $album['sort_date'] = substr((string) $date, 0, 10);
    $groups[substr($album['sort_date'], 0, 4) ?: 'Undated'][] = $album;
}
krsort($groups);
foreach ($groups as &$groupAlbums) {
    usort($groupAlbums, fn($a, $b) => strcmp($b['sort_date'], $a['sort_date']));
}
unset($groupAlbums);
$privateCount = count(array_filter($albums, fn($a) => $a['visibility'] === 'private'));
?>
<div class="page-head">
    <div>
        <h1>Albums</h1>
        <p class="muted"><?= count($albums) ?> album<?= count($albums) === 1 ? '' : 's' ?> · <?= $privateCount ?> private</p>
    </div>
    <button type="button" class="button button--primary" data-open-dialog="new-album">New album</button>
</div>

<?php if (!$albums): ?>
    <div class="empty">
        <p>No albums yet.</p>
        <button type="button" class="button" data-open-dialog="new-album">Create your first album</button>
    </div>
<?php else: ?>
    <div class="album-toolbar" data-album-filter>
        <label class="search-field">
            <span class="visually-hidden">Search albums</span>
            <input type="search" placeholder="Search title, tag or category…  ( / )" autocomplete="off" data-album-search>
        </label>
        <div class="segmented segmented--compact" role="group" aria-label="Visibility">
            <label><input type="radio" name="album-visibility" value="" checked> All</label>
            <label><input type="radio" name="album-visibility" value="public"> Public</label>
            <label><input type="radio" name="album-visibility" value="private"> Private</label>
        </div>
    </div>
    <nav class="year-nav" aria-label="Jump to year">
        <?php foreach ($groups as $year => $groupAlbums): ?>
            <a href="#year-<?= e($year) ?>" data-year-link="<?= e($year) ?>"><?= e($year) ?> <span class="muted"><?= count($groupAlbums) ?></span></a>
        <?php endforeach; ?>
    </nav>
    <p class="empty" data-no-results hidden>No albums match.</p>

    <?php foreach ($groups as $year => $groupAlbums): ?>
        <section class="year-group" id="year-<?= e($year) ?>" data-year-group="<?= e($year) ?>">
            <h2 class="year-heading"><?= e($year) ?> <span class="muted" data-year-count><?= count($groupAlbums) ?> album<?= count($groupAlbums) === 1 ? '' : 's' ?></span></h2>
            <ul class="album-grid">
                <?php foreach ($groupAlbums as $album):
                    $cats = album_categories($album);
                    $tags = album_tags($album);
                    $search = mb_strtolower(implode(' ', [$album['title'], $album['slug'], $album['description'], implode(' ', $cats), implode(' ', $tags)]));
                ?>
                    <li data-album-card data-search="<?= e($search) ?>" data-visibility="<?= e($album['visibility']) ?>">
                        <a class="album-card" href="/albums/<?= e($album['id']) ?>">
                            <span class="album-cover">
                                <?php if ($album['cover']): ?>
                                    <img src="<?= e(dashboard_thumb($album['cover'])) ?>" alt="" loading="lazy">
                                <?php endif; ?>
                                <?php if ($album['visibility'] === 'private'): ?><span class="badge badge--private">Private</span><?php endif; ?>
                            </span>
                            <span class="album-title"><?= e($album['title']) ?></span>
                            <span class="muted small">
                                <?= (int) $album['photo_count'] ?> photo<?= (int) $album['photo_count'] === 1 ? '' : 's' ?>
                                <?php $date = format_date($album['sort_date']); ?>
                                <?= $date ? '· ' . e($date) : '' ?>
                            </span>
                            <?php if ($cats || $tags): ?>
                                <span class="chips chips--card">
                                    <?php foreach ($cats as $slug): ?><span class="chip chip--category"><?= e($slug) ?></span><?php endforeach; ?>
                                    <?php foreach (array_slice($tags, 0, 3) as $tag): ?><span class="chip">#<?= e($tag) ?></span><?php endforeach; ?>
                                </span>
                            <?php endif; ?>
                        </a>
                    </li>
                <?php endforeach; ?>
            </ul>
        </section>
    <?php endforeach; ?>
<?php endif; ?>

<dialog id="new-album" class="dialog">
    <form class="stack" data-action="album-create">
        <h2>New album</h2>
        <label>Title <input name="title" required autofocus></label>
        <fieldset class="segmented">
            <legend>Visibility</legend>
            <label><input type="radio" name="visibility" value="private" checked> Private</label>
            <label><input type="radio" name="visibility" value="public"> Public</label>
        </fieldset>
        <p class="muted small">Private albums only appear on the site in preview mode. You can change this later.</p>
        <div class="dialog-actions">
            <button type="button" class="button" data-close-dialog>Cancel</button>
            <button type="submit" class="button button--primary">Create</button>
        </div>
    </form>
</dialog>
