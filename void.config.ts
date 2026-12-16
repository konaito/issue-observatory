import { defineConfig } from "void/config"
import { LOCAL_SETTINGS, readSettings, voidConfig } from "./lib/settings"

// 設定ファイルが無いときは、手元の開発とテストとビルドだけができる形になる。公開先も Access の値も持たないので、出しても誰にも開かない
export default defineConfig(voidConfig(readSettings() ?? LOCAL_SETTINGS))
