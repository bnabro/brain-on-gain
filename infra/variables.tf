variable "domain" {
  description = "The site's domain name, without www"
  type        = string
  default     = "brainongain.com"
}

variable "github_repo" {
  description = "Repository allowed to deploy, as owner/name"
  type        = string
  default     = "bnabro/brain-on-gain"
}

variable "github_owner_id" {
  description = "Numeric GitHub owner ID (see README)"
  type        = string
}

variable "github_repo_id" {
  description = "Numeric GitHub repository ID (see README)"
  type        = string
}
