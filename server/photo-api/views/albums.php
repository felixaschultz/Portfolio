<?php defined('PHOTO_API') || exit; ?>
<div class="page-head">
    <div>
        <h1>Albums</h1>
        <p class="muted"><?= count($albums) ?> album<?= count($albums) === 1 ? '' : 's' ?></p>
    </div>
    <button type="button" class="button button--primary" data-open-dialog="new-album">New album</button>
</div>

<?php if (!$albums): ?>
    <div class="empty">
        <p>No albums yet.</p>
        <button type="button" class="button" data-open-dialog="new-album">Create your first album</button>
    </div>
<?php else: ?>
    <ul class="album-grid">
        <?php foreach ($albums as $album): ?>
            <li>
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
                        <?php $date = format_date($album['taken_at'] ?? $album['first_taken_at']); ?>
                        <?= $date ? '· ' . e($date) : '' ?>
                    </span>
                </a>
            </li>
        <?php endforeach; ?>
    </ul>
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
