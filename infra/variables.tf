variable "domain" {
  description = "The site's domain name, without www"
  type        = string
  default     = "brainongain.com"
}

variable "environment" {
  description = "dev for now; prod later"
  type        = string
  default     = "dev"
}

variable "database_cluster" {
  description = "The shared Aurora cluster, made by aws-platform-lab"
  type        = string
  default     = "brain-on-gain-dev"
}

variable "platform_prefix" {
  description = "Where aws-platform-lab names app secrets: <prefix>/<app>/database"
  type        = string
  default     = "platform-dev/apps"
}

variable "local_origins" {
  description = "Addresses that may also sign in, for running the site on your own machine"
  type        = list(string)
  default     = ["http://localhost:8000"]
}

variable "github_owner_id" {
  description = "Numeric GitHub owner ID (see README)"
  type        = string
}

variable "github_repo_id" {
  description = "Numeric GitHub repository ID (see README)"
  type        = string
}
