# Checkpoint 1 -- tool-call REQUEST policy.
# Runs BEFORE a tool executes what the external LLM asked for.
# Decision schema: { action, rule, reason, params }
# "action" names a handler registered in src/actions/registry.ts.
package gatekeeper.checkpoint1

import rego.v1

default decision := {
	"action": "allow",
	"rule": "default-allow",
	"reason": "No policy rule matched; default allow",
	"params": {},
}

# Unreleased pricing must never leave to the external LLM.
decision := result if {
	input.tool == "get_pricing_sheet"
	input.facts.contains_unreleased_data == true
	result := {
		"action": "deny",
		"rule": "no-unreleased-pricing",
		"reason": "Unreleased pricing data must not be disclosed to the external LLM",
		"params": {},
	}
}

# Bulk ticket exports (more than 10) get capped and stripped of
# attachments / full history rather than denied outright -- the task
# can usually still be done with less.
decision := result if {
	input.tool == "get_support_tickets"
	input.requested.count > 10
	result := {
		"action": "trim",
		"rule": "ticket-volume-cap",
		"reason": "Bulk ticket exports exceed the per-request cap of 10; capped and stripped of attachments and full history",
		"params": {
			"count": 10,
			"includeAttachments": false,
			"includeFullHistory": false,
		},
	}
}
