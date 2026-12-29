<?php

declare(strict_types=1);

namespace Pressa;

/** A page of comments. Written by scripts/reference.ts. */
final readonly class CommentList
{
    public function __construct(
        /** @var list<Comment> Comments, newest first. */
        public array $items,
        /** @var int This page. */
        public int $page,
        /** @var int How many pages there are. */
        public int $pages,
        /** @var int How many comments there are. */
        public int $total,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            items: array_map(Comment::from(...), $data['items']),
            page: $data['page'],
            pages: $data['pages'],
            total: $data['total'],
        );
    }
}
