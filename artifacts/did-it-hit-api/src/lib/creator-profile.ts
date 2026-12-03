export function publicCreator<T extends {id:number;avatar?:string|null;creator_access_enabled?:boolean}>(creator:T) {
  const {creator_access_enabled:_access,...safe}=creator;
  return {...safe,avatar:creator.avatar?.startsWith("/objects/")?`/api/dih/creator/avatar/${creator.id}?v=${encodeURIComponent(creator.avatar.split("/").pop()!)}`:creator.avatar};
}
