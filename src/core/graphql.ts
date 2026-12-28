import {
  execute,
  GraphQLBoolean,
  GraphQLEnumType,
  GraphQLError,
  GraphQLID,
  GraphQLInputObjectType,
  GraphQLInt,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLSchema,
  GraphQLString,
  Kind,
  parse,
  validate,
  valueFromASTUntyped,
  type DocumentNode,
  type ExecutionResult,
  type GraphQLFieldConfigMap,
  type SelectionSetNode,
} from 'graphql';
import { t } from './i18n.ts';
import type { Post } from './posts.ts';
import {
  about,
  createEntry,
  deleteEntry,
  entryBase,
  entryParts,
  explain,
  findEntry,
  listAuthors,
  listEntries,
  listTerms,
  mediaFolders,
  Refusal,
  searchMedia,
  updateEntry,
  type Access,
  type ListInput,
} from './service.ts';

const MAX_LENGTH = 20_000;
const MAX_DEPTH = 10;
const MAX_FIELDS = 300;
/** Work that one request may cause; lists multiply what the document asks for. */
const BUDGET = 2500;
const spent = new WeakMap<Access, number>();
function charge(access: Access, cost: number): void {
  const total = (spent.get(access) ?? 0) + cost;
  spent.set(access, total);
  if (total > BUDGET) throw new Refusal(400, 'Zapytanie jest zbyt rozbudowane. Podziel je na mniejsze.');
}

const required = (type: any): any => new GraphQLNonNull(type);
const list = (type: any): any => required(new GraphQLList(required(type)));
const text = { type: GraphQLString };
const integer = { type: GraphQLInt };
const name = { type: required(GraphQLString) };
const count = { type: required(GraphQLInt) };
const Json = new GraphQLScalarType({
  name: 'JSON',
  description: 'Any JSON value.',
  parseValue: (value) => value,
  parseLiteral: (node, variables) => valueFromASTUntyped(node, variables),
});

const Type = new GraphQLObjectType({ name: 'ContentType', fields: { name, label: name, taxonomies: { type: list(GraphQLString) } } });
const Taxonomy = new GraphQLObjectType({ name: 'Taxonomy', fields: { name, label: name } });
const Site = new GraphQLObjectType({
  name: 'Site',
  fields: {
    title: name,
    tagline: name,
    url: name,
    languages: { type: list(GraphQLString) },
    types: { type: list(Type) },
    taxonomies: { type: list(Taxonomy) },
  },
});
const Term = new GraphQLObjectType({
  name: 'Term',
  fields: {
    id: count,
    name,
    slug: name,
    taxonomy: name,
    description: text,
    parent: integer,
    language: name,
    url: name,
    entries: { type: GraphQLInt, description: 'Number of published entries.' },
  },
});
const Author = new GraphQLObjectType({ name: 'Author', fields: { id: count, name, slug: text, bio: text, url: text } });
const Media = new GraphQLObjectType({
  name: 'Media',
  fields: { id: count, url: name, title: text, alt: text, type: name, width: integer, height: integer, folder: integer },
});
const Folder = new GraphQLObjectType({ name: 'MediaFolder', fields: { id: count, name, parent: integer, files: count } });
const MediaPage = new GraphQLObjectType({
  name: 'MediaPage',
  fields: { items: { type: list(Media) }, page: count, pages: count, total: count },
});
const choice = (label: string, values: string[]) =>
  new GraphQLEnumType({ name: label, values: Object.fromEntries(values.map((value) => [value, { value }])) });
const Status = choice('Status', ['publish', 'draft', 'pending', 'revise', 'private', 'future', 'trash']);
const Sort = choice('Sort', ['date', 'updated', 'title', 'position']);
const Order = choice('Order', ['asc', 'desc']);

type Part = keyof ReturnType<typeof entryParts>;
const part = (key: Part, type: any, description?: string) => ({
  type,
  description,
  resolve: (post: Post, _: unknown, access: Access): unknown => {
    charge(access, key === 'content' ? 5 : 1);
    return entryParts(access, post)[key]();
  },
});
const base = (key: keyof ReturnType<typeof entryBase>, type: any) => ({ type, resolve: (post: Post) => entryBase(post)[key] });
const Entry: GraphQLObjectType = new GraphQLObjectType({
  name: 'Entry',
  fields: () => ({
    id: count,
    type: name,
    title: name,
    slug: name,
    status: { type: required(Status) },
    language: base('language', required(GraphQLString)),
    protected: base('protected', required(GraphQLBoolean)),
    parent: base('parent', GraphQLInt),
    published_at: text,
    expires_at: text,
    updated_at: text,
    version: { type: required(GraphQLInt), description: 'Raised by every save.' },
    url: part('url', required(GraphQLString)),
    excerpt: part('excerpt', GraphQLString),
    author: part('author', Author),
    authors: part('authors', list(Author)),
    image: part('image', Media),
    fields: part('fields', Json, 'Custom fields.'),
    content: part('content', GraphQLString, 'Finished HTML; null for a protected entry.'),
    source: part('source', GraphQLString, 'Editable HTML, for accounts that may edit the entry.'),
    terms: {
      type: list(Term),
      args: { taxonomy: text },
      resolve: async (post: Post, args: { taxonomy?: string }, access: Access) => {
        charge(access, 1);
        return Object.entries(await entryParts(access, post).terms())
          .filter(([key]) => !args.taxonomy || key === args.taxonomy)
          .flatMap(([, items]) => items);
      },
    },
    translations: {
      type: list(Entry),
      resolve: async (post: Post, _: unknown, access: Access) => {
        charge(access, 10);
        return Promise.all(Object.values(await entryParts(access, post).translations()).map((id) => findEntry(access, post.type, id)));
      },
    },
  }),
});
const EntryPage = new GraphQLObjectType({
  name: 'EntryPage',
  fields: { items: { type: list(Entry), resolve: (result) => result.posts }, page: count, pages: count, total: count },
});

const query: GraphQLFieldConfigMap<unknown, Access> = {
  site: { type: required(Site), resolve: about },
  entries: {
    type: required(EntryPage),
    args: {
      type: { type: required(GraphQLString), defaultValue: 'post' },
      search: text,
      term: integer,
      author: integer,
      page: integer,
      per_page: integer,
      sort: { type: Sort },
      order: { type: Order },
      status: { type: Status },
      language: text,
    },
    resolve: (_, args, access) => {
      charge(access, 25);
      return listEntries(access, args as ListInput);
    },
  },
  entry: {
    type: Entry,
    args: {
      type: { type: required(GraphQLString), defaultValue: 'post' },
      id: { type: required(GraphQLID), description: 'Number or slug.' },
    },
    resolve: (_, args, access) => {
      charge(access, 5);
      return findEntry(access, args.type, args.id);
    },
  },
  terms: {
    type: list(Term),
    args: { taxonomy: name },
    resolve: (_, { taxonomy }, access) => {
      charge(access, 25);
      return listTerms(taxonomy);
    },
  },
  authors: {
    type: list(Author),
    resolve: (_, __, access) => {
      charge(access, 25);
      return listAuthors();
    },
  },
  media_folders: {
    type: list(Folder),
    resolve: (_, __, access) => {
      charge(access, 25);
      return mediaFolders(access);
    },
  },
  media: {
    type: required(MediaPage),
    args: {
      search: text,
      folder: { type: GraphQLInt, description: 'Number of a folder; 0 means files outside of folders.' },
      page: integer,
      per_page: integer,
    },
    resolve: (_, args, access) => {
      charge(access, 25);
      return searchMedia(access, args);
    },
  },
};
const EntryInput = new GraphQLInputObjectType({
  name: 'EntryInput',
  fields: {
    title: text,
    slug: text,
    content: text,
    excerpt: text,
    status: { type: Status },
    password: text,
    template: text,
    language: text,
    translates: integer,
    image: integer,
    parent: integer,
    author: integer,
    published_at: text,
    expires_at: text,
    version: { type: GraphQLInt, description: 'Version the change started from. A newer one stored in the meantime refuses the change.' },
    comments_open: { type: GraphQLBoolean },
    terms: { type: Json, description: 'Numbers of terms by taxonomy: {category: [1, 2]}.' },
    fields: { type: Json },
  },
});
const mutation: GraphQLFieldConfigMap<unknown, Access> = {
  createEntry: {
    type: required(Entry),
    args: { type: name, input: { type: required(EntryInput) } },
    resolve: (_, args, access) => createEntry(access, args.type, { ...args.input }),
  },
  updateEntry: {
    type: required(Entry),
    args: { type: name, id: count, input: { type: required(EntryInput) } },
    resolve: (_, args, access) => updateEntry(access, args.type, args.id, { ...args.input }),
  },
  deleteEntry: {
    type: required(GraphQLBoolean),
    args: { type: name, id: count },
    resolve: async (_, args, access) => {
      await deleteEntry(access, args.type, args.id);
      return true;
    },
  },
};
export const schema = new GraphQLSchema({
  query: new GraphQLObjectType({ name: 'Query', fields: query }),
  mutation: new GraphQLObjectType({ name: 'Mutation', fields: mutation }),
});

interface Size {
  fields: number;
  depth: number;
}
/** Counts fields with fragments expanded. Runs after validation, which has already refused fragments that contain themselves. */
function measure(document: DocumentNode): Size {
  const fragments = new Map(
    document.definitions.flatMap((item) => (item.kind === Kind.FRAGMENT_DEFINITION ? [[item.name.value, item.selectionSet] as const] : [])),
  );
  const known = new Map<SelectionSetNode, Size>();
  const size = (set: SelectionSetNode | undefined): Size => {
    if (!set) return { fields: 0, depth: 0 };
    const cached = known.get(set);
    if (cached) return cached;
    const total = { fields: 0, depth: 0 };
    for (const node of set.selections) {
      // Introspection reads the schema from memory and goes deep by nature.
      const inner =
        node.kind === Kind.FIELD && node.name.value.startsWith('__')
          ? { fields: 0, depth: 0 }
          : size(node.kind === Kind.FRAGMENT_SPREAD ? fragments.get(node.name.value) : node.selectionSet);
      const own = node.kind === Kind.FIELD ? 1 : 0;
      total.fields += inner.fields + own;
      total.depth = Math.max(total.depth, inner.depth + own);
    }
    known.set(set, total);
    return total;
  };
  const sizes = document.definitions.map((item) =>
    item.kind === Kind.OPERATION_DEFINITION ? size(item.selectionSet) : { fields: 0, depth: 0 },
  );
  return { fields: sizes.reduce((sum, item) => sum + item.fields, 0), depth: Math.max(0, ...sizes.map((item) => item.depth)) };
}

export interface GraphqlInput {
  query?: unknown;
  variables?: unknown;
  operationName?: unknown;
}
/** Answers a query. `reading` refuses mutations, which must not travel in an address. */
export async function runGraphql(
  input: GraphqlInput,
  access: Access,
  reading = false,
): Promise<{ status: number; result: ExecutionResult }> {
  const refuse = (message: string, status = 400) => ({ status, result: { errors: [new GraphQLError(t(message))] } });
  if (typeof input.query !== 'string' || !input.query || input.query.length > MAX_LENGTH)
    return refuse('Zapytanie jest puste albo za długie.');
  let document: DocumentNode;
  try {
    document = parse(input.query, { maxTokens: 4000 });
  } catch (error) {
    return { status: 400, result: { errors: [error as GraphQLError] } };
  }
  const errors = validate(schema, document, undefined, { maxErrors: 10 });
  if (errors.length) return { status: 400, result: { errors } };
  const { fields, depth } = measure(document);
  if (fields > MAX_FIELDS || depth > MAX_DEPTH) return refuse('Zapytanie jest zbyt rozbudowane. Podziel je na mniejsze.');
  if (reading && document.definitions.some((item) => item.kind === Kind.OPERATION_DEFINITION && item.operation !== 'query'))
    return refuse('Zmiany wysyłaj metodą POST.', 405);
  const variables = input.variables && typeof input.variables === 'object' ? (input.variables as Record<string, unknown>) : undefined;
  const result = (await execute({
    schema,
    document,
    contextValue: access,
    variableValues: variables,
    operationName: typeof input.operationName === 'string' ? input.operationName : undefined,
  })) as ExecutionResult;
  const failures = result.errors?.map((error) => {
    const cause = error.cause;
    if (!(cause instanceof Error)) return error;
    const { status, message } = explain(cause);
    return new GraphQLError(message, { nodes: error.nodes, path: error.path, extensions: { status } });
  });
  return { status: 200, result: failures ? { ...result, errors: failures } : result };
}
