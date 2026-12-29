<?php

declare(strict_types=1);

namespace Pressa;

/** A comment. Written by scripts/reference.ts. */
final readonly class Comment
{
    public function __construct(
        /** @var int Number. */
        public int $id,
        /** @var int Number of the entry. */
        public int $entry,
        /** @var int|null Number of the comment it answers. */
        public ?int $parent,
        /** @var string Name of the person. */
        public string $author,
        /** @var string Plain text. */
        public string $content,
        /** @var string `approved`, `pending`, `spam` or `trash`. */
        public string $status,
        /** @var \DateTimeImmutable When it was written. */
        public \DateTimeImmutable $created_at,
        /** @var \DateTimeImmutable|null When it was corrected. */
        public ?\DateTimeImmutable $edited_at,
        /** @var string|null Address of the person, for accounts that moderate. */
        public ?string $email,
        /** @var string|null Site of the person, for accounts that moderate. */
        public ?string $url,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            entry: $data['entry'],
            parent: $data['parent'] ?? null,
            author: $data['author'],
            content: $data['content'],
            status: $data['status'],
            created_at: new \DateTimeImmutable($data['created_at']),
            edited_at: isset($data['edited_at']) ? new \DateTimeImmutable($data['edited_at']) : null,
            email: $data['email'] ?? null,
            url: $data['url'] ?? null,
        );
    }
}
