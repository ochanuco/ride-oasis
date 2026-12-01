provider "google" {
  project = var.project_id
  region  = var.region
}

data "google_project" "this" {}

locals {
  # SA は ochanuco/chabatake が管理する（gcp/app_ride_oasis.tf）
  ingest_sa_member   = "serviceAccount:ride-oasis-ingest@${var.project_id}.iam.gserviceaccount.com"
  dataform_sa_email  = "ride-oasis-dataform@${var.project_id}.iam.gserviceaccount.com"
  dataform_sa_member = "serviceAccount:${local.dataform_sa_email}"
  dataform_agent     = "serviceAccount:service-${data.google_project.this.number}@gcp-sa-dataform.iam.gserviceaccount.com"

  # 書き込む側（collector）が src/schema.ts から書き出した定義を、表の定義の正本にする
  schema_dir = "../../../workers/collector/schemas"

  # 閉店の判定に 3 か月分の履歴が要るので、その倍を残す
  raw_retention_ms = 180 * 24 * 60 * 60 * 1000

  datasets = {
    stores_raw         = "取得元が返した店舗の生データ。append-only"
    stores_ops         = "run と shard の実行の記録"
    supply_points_stg  = "raw を店舗ごとの最新に展開したもの"
    supply_points_mart = "配布 Worker が読む補給地点"
  }
}

resource "google_bigquery_dataset" "this" {
  for_each = local.datasets

  dataset_id  = each.key
  description = each.value
  location    = var.region
}

# 全チェーンを 1 つの表に追記する。閉店の判定に使う 3 か月分より長く残し、それ以前の partition は消える
resource "google_bigquery_table" "store_snapshots" {
  dataset_id          = google_bigquery_dataset.this["stores_raw"].dataset_id
  table_id            = "store_snapshots"
  schema              = file("${path.module}/${local.schema_dir}/store_snapshots.json")
  deletion_protection = true

  time_partitioning {
    type          = "DAY"
    field         = "fetched_at"
    expiration_ms = local.raw_retention_ms
  }
}

resource "google_bigquery_table" "runs" {
  dataset_id          = google_bigquery_dataset.this["stores_ops"].dataset_id
  table_id            = "runs"
  schema              = file("${path.module}/${local.schema_dir}/runs.json")
  deletion_protection = true

  time_partitioning {
    type  = "DAY"
    field = "started_at"
  }
}

resource "google_bigquery_table" "shard_results" {
  dataset_id          = google_bigquery_dataset.this["stores_ops"].dataset_id
  table_id            = "shard_results"
  schema              = file("${path.module}/${local.schema_dir}/shard_results.json")
  deletion_protection = true

  time_partitioning {
    type  = "DAY"
    field = "started_at"
  }
}

# Worker は insertAll と、週の締めの cron が ops を読むクエリだけを行う。鍵が漏れても届くのは raw と ops の 3 つの表まで。
# dataEditor は読み取りを含むので、ops の読み取りに別の role は要らない
resource "google_bigquery_table_iam_member" "ingest" {
  # 表のリソースをまるごと渡すと、廃止予定の属性まで読んで警告が出るので、名前だけを渡す
  for_each = {
    store_snapshots = { dataset_id = google_bigquery_table.store_snapshots.dataset_id, table_id = google_bigquery_table.store_snapshots.table_id }
    runs            = { dataset_id = google_bigquery_table.runs.dataset_id, table_id = google_bigquery_table.runs.table_id }
    shard_results   = { dataset_id = google_bigquery_table.shard_results.dataset_id, table_id = google_bigquery_table.shard_results.table_id }
  }

  dataset_id = each.value.dataset_id
  table_id   = each.value.table_id
  role       = "roles/bigquery.dataEditor"
  member     = local.ingest_sa_member
}

# 配布 Worker は mart を読むだけ。クエリジョブを作る権限は project 側（chabatake）の付与に依存する
resource "google_bigquery_dataset_iam_member" "ingest_mart_reader" {
  dataset_id = google_bigquery_dataset.this["supply_points_mart"].dataset_id
  role       = "roles/bigquery.dataViewer"
  member     = local.ingest_sa_member
}

# raw と ops は読むだけ。Dataform の assertion は書き込める stg に置く
resource "google_bigquery_dataset_iam_member" "dataform" {
  for_each = {
    stores_raw         = "roles/bigquery.dataViewer"
    stores_ops         = "roles/bigquery.dataViewer"
    supply_points_stg  = "roles/bigquery.dataEditor"
    supply_points_mart = "roles/bigquery.dataEditor"
  }

  dataset_id = google_bigquery_dataset.this[each.key].dataset_id
  role       = each.value
  member     = local.dataform_sa_member
}

# Dataform が GitHub から読むための token。値は手で入れる
resource "google_secret_manager_secret" "dataform_git_token" {
  secret_id = "ride-oasis-dataform-git-token"

  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_iam_member" "dataform_git_token" {
  secret_id = google_secret_manager_secret.dataform_git_token.id
  role      = "roles/secretmanager.secretAccessor"
  member    = local.dataform_agent
}

resource "google_dataform_repository" "ride_oasis" {
  name            = "ride-oasis"
  region          = var.region
  service_account = local.dataform_sa_email

  git_remote_settings {
    url                                 = var.github_repository_url
    default_branch                      = "main"
    authentication_token_secret_version = "${google_secret_manager_secret.dataform_git_token.id}/versions/latest"
  }

  depends_on = [google_secret_manager_secret_iam_member.dataform_git_token]
}

resource "google_dataform_repository_release_config" "main" {
  name          = "main"
  region        = var.region
  repository    = google_dataform_repository.ride_oasis.name
  git_commitish = "main"
  # workflow config の起動前に最新の main を compile しておく
  cron_schedule = "50 6 * * 1"
  time_zone     = "Asia/Tokyo"
}

# Collector の planner（月曜 01:00 JST）の 6 時間後
resource "google_dataform_repository_workflow_config" "weekly" {
  name           = "weekly"
  region         = var.region
  repository     = google_dataform_repository.ride_oasis.name
  release_config = google_dataform_repository_release_config.main.id
  cron_schedule  = "0 7 * * 1"
  time_zone      = "Asia/Tokyo"

  invocation_config {
    service_account = local.dataform_sa_email
  }
}
