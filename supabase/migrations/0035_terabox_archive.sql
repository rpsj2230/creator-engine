-- TeraBox as an archive for published videos (moved there some days after
-- they went out on every channel; they still play in the app). Its login is
-- kept in Vault like every other storage target's credentials.

alter type public.storage_provider add value if not exists 'terabox';
