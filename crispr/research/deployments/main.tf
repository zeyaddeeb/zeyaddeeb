locals {
  image_repository = "${data.aws_caller_identity.current.account_id}.dkr.ecr.${data.aws_region.current.region}.amazonaws.com/zeyaddeeb/crispr-research"
}

resource "helm_release" "crispr_research" {
  name          = "crispr-research"
  chart         = "${path.module}/helm"
  namespace     = var.namespace
  wait          = false
  wait_for_jobs = false
  timeout       = 1200
  max_history   = 5

  values = [
    templatefile("${path.module}/overrides.yaml", {
      image_repository = local.image_repository
    })
  ]
}
